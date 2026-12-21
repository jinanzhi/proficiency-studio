generate_3d 的 assembly 接收 Forma 脚本，单独传入。每行 名称 = 形体 | 操作，按顺序执行。辅助几何名称以 _ 开头。
单位米，Z 向上，角度用度。box(w,d,h)、cyl(r,h)、sphere(r)、torus(R,r)、revolve([(半径,z),...])。
loft([(z,[(x,y),...]),...]) 各层顶点数量、绕序相同。
操作 move(x,y,z)、rot(x,y,z)、bevel("vertical",半径)、cut(_名称)、union(_名称)、mat("名称",color=(r,g,b),metallic=金属度,roughness=粗糙度)，材质参数取 0 到 1。
导出 GLB 保留独立零件，枢轴在包围盒中心。需要联动时在各行末尾加相同的 group("组名")，通过父节点控制。
