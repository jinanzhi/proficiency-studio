角色待机与动态壁纸。用 list_attachments 取图，run_python 调用 from cutout_kit import cutout。
cutout(image, name="rig") 输出离线 HTML 和 ZIP（透明分片、rig.json、壁纸）。角色单图自动拆件、补全和绑定，优先直接传原图。识别到局部弹性后可调 chest（默认 0.65，0 关闭）。PSD 按分层初始化关节、眨眼和摆动。分离素材按透明间隙拆分。
按支撑方式选 pose：stand 站立、crouch 蹲姿、side 侧躺、recline 斜靠、float 悬浮、float_seat 坐姿悬浮。可用 pins=[[横坐标,纵坐标,半径]] 固定接触点，坐标按宽高、半径按短边归一化。cutout 和 retune 通用。
修改已有动画用 from cutout_kit import retune，retune(zip路径,name="新版",effects={},tune={},regions=[]) 复用分层。cutout 也接受这三项。先看 rig.json 的 layers 名称。
effects 可调 tempo（节奏 0.55~1.6），sway（重心）、arms（手臂）、depth（肩腰联动）、inertia（惯性）为 0~2。其他效果按倍率调，0 关闭。headTurn（双眼定位转头）、hair、breath、gaze、ambient、lights、grip、pendant、ribbon 范围 0~2，blink、chest 为 0~1。tune={图层名:参数字典} 可调 parent、pivot、angle、phase、bend、depth、breath、blink，关节 gain，局部弹性 shift（水平 ±0.5）、rise（垂直 ±0.22）。
regions 可添加局部循环形变，每项填 name、parent、rect（原图 x,y,宽,高）、move（宽高比例 dx,dy，各 ±0.15 内）、period（秒）。
细调 PSD 用 parts={图层名:动作字典}。手工拆件用从后到前的 parts 列表，每层传 name 和原图 polygon 或同画布透明 layer。动作可选 parent、pivot、angle、phase、breath、blink、bend、depth。底图默认固定，locked=False 可解锁。

可用后台浏览器打开导出的 HTML，screenshot(frames=4) 按时间对照动作。发现错层或脱节时检查 rig.json 的 parent 和 pivot，用 retune 调整后复看。
