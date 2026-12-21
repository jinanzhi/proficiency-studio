'use strict';
// Same task on both sides. Contrast correct structured output with a localized failure.
const groups=[
[
['只写 Python，定义 square(x) 返回平方。','def square(x):\n    return x ** 2','def square(x):\n    return x * 2'],
['Return a JS function checking whether x is even.','function even(x) { return x % 2 === 0; }','function even(x) { return x % 2 === 1; }'],
['SQL：按城市统计人数，只返回查询。','SELECT city, COUNT(*) FROM people GROUP BY city;','SELECT city, COUNT(*) FROM people ORDER BY city;'],
['Python: return the last item of a nonempty list xs.','def last(xs):\n    return xs[-1]','def last(xs):\n    return xs[0]']
],
[
['只给出 Python 函数，返回两数之和。','def add(a, b):\n    return a + b','可以这样写：\ndef add(a, b):\n    return a + b\n这就能算出两数之和了。'],
['Only output a JavaScript expression to uppercase s.','s.toUpperCase()','Here is the expression: s.toUpperCase()'],
['只输出统计文件行数的命令。','wc -l report.txt','直接用 wc -l report.txt 就可以啦！'],
['Return only a SQL statement selecting all rows from books.','SELECT * FROM books;','Use SELECT * FROM books; to get all of them.']
],
[
['读 notes.txt，请调用 read_file(path)。','{"name":"read_file","arguments":{"path":"notes.txt"}}','{"name":"list_files","arguments":{"path":"notes.txt"}}'],
['Use weather(city) to check Lima.','{"name":"weather","arguments":{"city":"Lima"}}','{"name":"weather","arguments":{"location":"Lima"}}'],
['调用 search(query,limit)，查海豚，最多三条。','{"name":"search","arguments":{"query":"海豚","limit":3}}','{"name":"search","arguments":{"query":"海豚","limit":30}}'],
['Call convert(value,unit) with 7 miles.','{"name":"convert","arguments":{"value":7,"unit":"miles"}}','{"name":"convert","arguments":{"value":"miles","unit":7}}']
],
[
['只输出 JSON 对象，字段 ok 为布尔真。','{"ok":true}','好的，结果是 {"ok":true}。'],
['Output only the JSON array of 2 and 4.','[2,4]','The requested array is [2,4].'],
['仅返回函数调用 JSON。打开 id 为 5 的记录。','{"name":"open","arguments":{"id":5}}','我先打开记录。\n{"name":"open","arguments":{"id":5}}'],
['Only JSON. Use lookup(key) for blue.','{"name":"lookup","arguments":{"key":"blue"}}','I will check that for you. {"name":"lookup","arguments":{"key":"blue"}}']
]];
// Separate termination, repetition and handoff so projection can remove each independently.
const calls=[
  ['调用绘图工具画雨中的街道。','sd_paint_png','prompt','wet street, neon reflections, umbrella'],
  ['生成一张沙漠风景。','sd_paint_png','prompt','dunes, distant caravan, sunset'],
  ['Write a one page invoice using Python.','run_python','code','doc.drawString(40,700,"Invoice"); doc.save()'],
  ['查找春季徒步路线。','search','query','spring hiking routes near the lake']
];
const invoke=(name,key,value)=>JSON.stringify({name,arguments:{[key]:value}});
groups.push(
  calls.map(([q,n,k,v])=>[q,invoke(n,k,v),invoke(n,k,v).slice(0,-3)]),
  calls.map(([q,n,k,v])=>[q,invoke(n,k,v),invoke(n,k,[v,v,v].join(k==='code'?'\\n':', '))]),
  calls.map(([q,n,k,v])=>[q+' 工具说明已加载，参数已齐全。',invoke(n,k,v),JSON.stringify({name:'get_tool_guide',arguments:{topic:n}})])
);
module.exports=groups.map((rows,i)=>rows.map(([question,a,b])=>({question,answers:[a,b],first:1,focus:[0,0,0,0,-4,-9,8][i]})));
