"""Editable vector drawing primitives. One path list, parallel SVG and PDF output."""
from studio import *
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor
from math import sin,cos,pi
def mix(a,b,f):
    return '#'+''.join(f'{round(255*v):02x}' for v in (np.array(to_rgb(a))*(1-f)+np.array(to_rgb(b))*f))
def fmt(x):return str(round(x,4))
def smooth(v,closed=True,tension=.9):
    v=np.asarray(v)
    res=[('M',*v[0])]
    for i in range(len(v)-(0 if closed else 1)):
        q=v[i];u=v[(i+1)%len(v)]
        p=v[i-1] if i or closed else q
        t=v[(i+2)%len(v)] if i+2<len(v) or closed else u
        res.append(('C',*(q+(u-p)*tension/6),*(u-(t-q)*tension/6),*u))
    if closed:res.append(('Z',))
    return res
def oval(x,y,w,h,t=0):
    v=np.array([cos(t),sin(t)])*w/2
    u=np.array([-sin(t),cos(t)])*h/2
    c=np.array([x,y])
    p=[('M',*(c+v))]
    for a,b in [(v,u),(u,-v),(-v,-u),(-u,v)]:
        p.append(('C',*(c+a+.552285*b),*(c+b+.552285*a),*(c+b)))
    return p+[('Z',)]
def rectangle(x,y,w,h):return [('M',x,y),('L',x+w,y),('L',x+w,y+h),('L',x,y+h),('Z',)]
def radial(x,y,r,*colors):return ('r',(x,y,r),colors)
def linear(x,y,u,v,*colors):return ('l',(x,y,u,v),colors)
class Art:
    def __init__(self,path,w,h):
        self.path=path
        self.svg=ET.Element('{'+sv+'}svg',nsmap={None:sv,'inkscape':ink},width=f'{w}mm',height=f'{h}mm',viewBox=f'0 0 {w*mm} {h*mm}')
        self.defs=ET.SubElement(self.svg,'{'+sv+'}defs')
        self.root=ET.SubElement(self.svg,'{'+sv+'}g',transform='scale('+str(mm)+')')
        self.g=self.root
        self.c=Canvas(str(path.with_suffix('.pdf')),pagesize=(w*mm,h*mm),pageCompression=1,invariant=1)
        self.c.translate(0,h*mm); self.c.scale(mm,-mm);self.c.setLineCap(1);self.c.setLineJoin(1)
        self.stack=[];self.n=0
    def group(self,name):
        assert not self.stack
        self.g=ET.SubElement(self.root,'{'+sv+'}g')
        self.g.set('{'+ink+'}label',name);self.g.set('{'+ink+'}groupmode','layer')
    def emit(self,cmd):
        p=self.c.beginPath();s=[]
        for op,*v in cmd:
            v=[round(float(z),4) for z in v]
            if op=='M':p.moveTo(*v)
            elif op=='L':p.lineTo(*v)
            elif op=='C':p.curveTo(*v)
            else:p.close()
            s.append(op+' '.join(map(str,v)))
        return p,''.join(s)
    def clip(self,cmd):
        p,d=self.emit(cmd); self.c.saveState()
        self.c.clipPath(p,stroke=0,fill=0,fillMode=1)
        self.n+=1;k='mask'+str(self.n)
        node=ET.SubElement(self.defs,'{'+sv+'}clipPath',id=k)
        ET.SubElement(node,'{'+sv+'}path',d=d)
        self.stack.append(self.g)
        self.g=ET.SubElement(self.g,'{'+sv+'}g',{'clip-path':'url(#'+k+')'})
    def unclip(self):
        self.c.restoreState();self.g=self.stack.pop()
    def draw(self,cmd,fill=None,edge=None,lw=.09,opacity=1):
        if opacity<1:
            self.c.saveState();self.c.setFillAlpha(opacity)
        p,d=self.emit(cmd)
        if isinstance(fill,tuple):
            kind,coords,col=fill
            self.n+=1;k='shade'+str(self.n)
            radialmode=kind=='r'
            node=ET.SubElement(self.defs,'{'+sv+'}'+('radialGradient' if radialmode else 'linearGradient'),id=k,gradientUnits='userSpaceOnUse')
            for attr,val in zip(['cx','cy','r'] if radialmode else ['x1','y1','x2','y2'],coords):node.set(attr,fmt(val))
            for j,color in enumerate(col):ET.SubElement(node,'{'+sv+'}stop',{'offset':str(j/(len(col)-1)),'stop-color':color})
            self.c.saveState();self.c.clipPath(p,stroke=0,fill=0,fillMode=1)
            (self.c.radialGradient if radialmode else self.c.linearGradient)(*coords,[HexColor(c) for c in col],extend=True)
            self.c.restoreState()
            brush='url(#'+k+')'
        else:
            brush=fill or 'none'
            if fill:self.c.setFillColor(HexColor(fill),alpha=opacity)
        if edge:self.c.setStrokeColor(HexColor(edge));self.c.setLineWidth(lw)
        if edge or isinstance(fill,str):self.c.drawPath(p,stroke=int(bool(edge)),fill=int(isinstance(fill,str)),fillMode=1)
        if opacity<1:self.c.restoreState()
        ET.SubElement(self.g,'{'+sv+'}path',d=d,fill=brush,stroke=edge or 'none',**({'fill-opacity':str(opacity)} if opacity<1 else {}),**{'stroke-width':fmt(lw),'stroke-linejoin':'round','stroke-linecap':'round'})
    def curve(self,pts,c,lw=.1):
        self.draw(smooth(pts,False),None,c,lw)
    def oval(self,x,y,w,h,col,edge=None,t=0,lw=.08):
        self.draw(oval(x,y,w,h,t),col,edge,lw)
    def save(self):
        assert not self.stack
        self.c.showPage();self.c.save()
        ET.ElementTree(self.svg).write(str(self.path.with_suffix('.svg')),encoding='utf-8',xml_declaration=True)
class DrawingPanel(Panel):
    def export(self,t,notes):
        plt.close(self.fig)
        self.art.save()
        self.fig=plt.figure(figsize=(self.w/25.4,self.h/25.4))
        if notes:notes(self)
        text(self.layer('Index'),.65,2.52,t,9.7,bold=True)
        write(self.fig,self.over)
        join(self.out,self.w,self.h,[(self.raw,0,0,'Artwork'),(self.over,0,0,'Annotations')])
        preview(self.out.with_suffix('.pdf'))
