#include <string>
#include <sstream>
#include "llama.h"
#include "ggml-backend.h"
#include "gguf.h"
#include <cmath>
#include <cstring>
#include <filesystem>
#include <iostream>
#include <stdexcept>
#include <vector>
#include <algorithm>

// Plain-text mode uses the final token. Token mode averages assistant positions only.
// For hyper-connections average the streams to match broadcast application.
struct Capture {
    int width, layers, sign=1, tokens=0, first=0, divisor=1;
    std::vector<bool> seen;
    std::vector<std::vector<double>> sum;
    bool invalid=false;
    Capture(int w,int l):width(w),layers(l),seen(l),sum(l,std::vector<double>(w)){}
    static bool eval(ggml_tensor * t,bool ask,void * data) {
        auto & c=*static_cast<Capture *>(data);
        const char * name=ggml_get_name(t);
        const bool hc=!strncmp(name,"l_last-",7);
        if (!hc && strncmp(name,"l_out-",6)) return !ask;
        char * end=nullptr;
        long il=strtol(name+(hc?7:6),&end,10);
        if (*end || il<=0 || il>=c.layers || c.first>=c.tokens) return !ask;
        if (ask) return true;
        const int64_t streams=hc?t->ne[1]:1, nt=t->ne[hc?2:1];
        if(c.seen[il] || t->type!=GGML_TYPE_F32 || !ggml_is_contiguous(t) ||
            t->ne[0]!=c.width || streams<1 || streams>128 || (nt!=c.tokens && !(nt==c.tokens-c.first && il==c.layers-1))) {
            c.invalid=true;return false;
        }
        const int rows=c.tokens-c.first;
        const size_t stride=size_t(c.width)*streams;
        std::vector<float> row(stride*rows);
        ggml_backend_tensor_get(t,row.data(),(nt-rows)*stride*sizeof(float),row.size()*sizeof(float));
        const double factor=double(c.sign)/(streams*c.divisor);
        for(size_t i=0;i<row.size();++i)c.sum[il][i%c.width]+=factor*row[i];
        c.seen[il]=true;
        return true;
    }
};

int wmain(int argc,wchar_t ** argv) try {
    if(argc==2 && std::wstring(argv[1])==L"--version"){std::cout<<"vector-forge 2\n";return 0;}
    const bool responses=argc==4 && std::wstring(argv[3])==L"--responses";
    if(argc!=3 && !responses)return 2;
    llama_backend_init();
    auto mp=llama_model_default_params();
    mp.n_gpu_layers=std::stoi(argv[2]);
    auto model=llama_model_load_from_file(std::filesystem::path(argv[1]).u8string().c_str(),mp);
    if(!model)return 3;
    const auto vocab=llama_model_get_vocab(model);
    Capture c(llama_model_n_embd(model),llama_model_n_layer(model));
    if(c.layers<2)return 4;
    char arch[128]={};
    if(llama_model_meta_val_str(model,"general.architecture",arch,sizeof(arch))<=0)return 4;
    auto cp=llama_context_default_params();
    cp.n_ctx=responses?4096:512;
    cp.n_batch=cp.n_ubatch=responses?128:512;
    cp.cb_eval=Capture::eval;cp.cb_eval_user_data=&c;
    auto ctx=llama_init_from_model(model,cp);
    if(!ctx)return 3;
    auto batch=llama_batch_ext_init(ctx);
    int count=0;
    std::string line;
    while(std::getline(std::cin,line)){
        if(line.empty())return 5;
        llama_token ids[4096];
        int n=0, start=0;
        if(responses){
            std::istringstream input(line);
            if(!(input>>start))return 5;
            int id;
            while(input>>id){
                if(n>=4096 || id<0 || id>=llama_vocab_n_tokens(vocab))return 6;
                ids[n++]=id;
            }
            if(!input.eof() || start<1 || start>=n)return 5;
        }else{
            for(size_t p=0;(p=line.find("\\n",p))!=std::string::npos;++p)line.replace(p,2,"\n");
            n=llama_tokenize(vocab,line.data(),int(line.size()),ids,512,true,true);
            if(n<=0 || n>512)return 6;
            start=n-1;
        }
        c.sign=count%2?-1:1;
        c.divisor=n-start;
        llama_memory_clear(llama_get_memory(ctx),true);
        for(int base=0;base<n;base+=int(cp.n_ubatch)){
            c.tokens=std::min(int(cp.n_ubatch),n-base);
            c.first=std::max(0,start-base);
            std::fill(c.seen.begin(),c.seen.end(),false);
            llama_batch_ext_clear(batch);
            for(llama_pos pos=base;pos<base+c.tokens;++pos){
                int i=llama_batch_ext_add_token(batch,0,ids[pos]);
                llama_batch_ext_set_pos(batch,i,&pos);
                llama_batch_ext_set_output_logits(batch,i,pos>=start);
            }
            if(llama_process(ctx,LLAMA_PROCESS_TYPE_DECODE,batch) || c.invalid)return 7;
            llama_synchronize(ctx);
            if(c.first<c.tokens && std::find(c.seen.begin()+1,c.seen.end(),false)!=c.seen.end())return 7;
        }
        if(++count%2==0)std::cout<<"PAIR "<<count/2<<std::endl;
    }
    if(!count || count%2 || !std::cin.eof())return 5;
    llama_batch_ext_free(batch);
    llama_free(ctx);llama_model_free(model);
    auto file=gguf_init_empty();
    gguf_set_val_str(file,"general.architecture","controlvector");
    gguf_set_val_str(file,"controlvector.model_hint",arch);
    gguf_set_val_i32(file,"controlvector.layer_count",c.layers-1);
    auto mem=ggml_init({(ggml_tensor_overhead()+size_t(c.width)*4+128)*c.layers,nullptr,false});
    for(int il=1;il<c.layers;il++){
        double norm=0;
        for(double v:c.sum[il])norm+=v*v;
        if(!std::isfinite(norm)||norm<1e-16)return 8;
        auto t=ggml_new_tensor_1d(mem,GGML_TYPE_F32,c.width);
        ggml_set_name(t,("direction."+std::to_string(il)).c_str());
        for(int j=0;j<c.width;j++)static_cast<float*>(t->data)[j]=float(c.sum[il][j]/std::sqrt(norm));
        gguf_add_tensor(file,t);
    }
    if(!gguf_write_to_file(file,"result.gguf",false))return 9;
    gguf_free(file);ggml_free(mem);llama_backend_free();
    return 0;
} catch(...) {return 10;}
