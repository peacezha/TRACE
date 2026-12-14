"""Standalone Matplotlib masters. Translation-only SVG / PDF compositing in mm."""
import matplotlib as mpl
mpl.use('Agg')
from pathlib import Path
from lxml import etree as ET
import json, hashlib, re, os
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle,Ellipse,Polygon,PathPatch,Circle
from matplotlib.path import Path as Path2
from matplotlib.colors import to_rgb,LinearSegmentedColormap
from matplotlib.lines import Line2D
from matplotlib.transforms import Affine2D
import numpy as np
import pymupdf as pdf
from PIL import Image
mm=72/25.4
sv='http://www.w3.org/2000/svg'
ink='http://www.inkscape.org/namespaces/inkscape'
ET.register_namespace('inkscape',ink)

def defaults():
    mpl.rcParams.update({'font.family':['Arial' if any(f.name=='Arial' for f in mpl.font_manager.fontManager.ttflist) else 'DejaVu Sans'],'font.size':7,'axes.linewidth':.58,'axes.edgecolor':'black','axes.labelcolor':'black','text.color':'black','xtick.color':'black','ytick.color':'black',
    'axes.spines.top':False,'axes.spines.right':False,'xtick.major.size':2.05,'ytick.major.size':2.05,
    'xtick.major.width':.53,'ytick.major.width':.53,'xtick.major.pad':1.9,'ytick.major.pad':1.9,
    'xtick.labelsize':6.35,'ytick.labelsize':6.35,'axes.labelpad':2,'legend.frameon':False,'legend.fontsize':6.5,
    'legend.borderaxespad':.2,'legend.handletextpad':.42,'legend.columnspacing':.95,'legend.handlelength':1.4,
    'lines.linewidth':.78,'pdf.fonttype':42,'svg.fonttype':'none','svg.hashsalt':'science4','image.interpolation':'none',
    'axes.unicode_minus':True,'savefig.bbox':None})
def text(a,x,y,s,size=6.8,c='black',ha='left',bold=False,**kw):
    return a.text(x,y,s,color=c,fontsize=size,fontweight='bold' if bold else 'normal',va='center',ha=ha,**kw)
def rect(a,x,y,w,h,c,edge='none',lw=.48,**kw):
    a.add_patch(Rectangle((x,y),w,h,fc=c,ec=edge,lw=lw,**kw))
def line(a,x,y,u,v,c='black',lw=.5,**kw):
    return a.plot([x,u],[y,v],color=c,lw=lw,solid_capstyle='butt',**kw)
def frame(a,lw=.55):
    for s in a.spines.values():s.set(visible=True,linewidth=lw,color='black')
    return a
def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def preview(path,width=None):
    with pdf.open(path) as d:
        d[0].get_pixmap(dpi=300).save(str(path.with_suffix('.png')))
    if width:
        img=Image.open(path.with_suffix('.png'))
        img.thumbnail((width,int(width*1.6)))
        img.save('lab-notebook/'+path.stem+'.png')
def write(fig,path):
    fig.savefig(path.with_suffix('.pdf'),transparent=True,metadata={'CreationDate':None})
    fig.savefig(path.with_suffix('.svg'),transparent=True,metadata={'Date':None})
    tree=ET.parse(str(path.with_suffix('.svg')))
    for node in tree.iter('{'+sv+'}g'):
        key=node.get('id','')
        if key.startswith('axes_'):
            ax=fig.axes[int(key.split('_')[1])-1]
            node.set('{'+ink+'}groupmode','layer')
            node.set('{'+ink+'}label',ax.get_label() or key)
    tree.write(str(path.with_suffix('.svg')),encoding='utf-8',xml_declaration=True)
    plt.close(fig)
def join(base,w,h,items):
    svg=ET.Element('{'+sv+'}svg',nsmap={None:sv,'inkscape':ink,'xlink':'http://www.w3.org/1999/xlink'},
        width=f'{w}mm',height=f'{h}mm',viewBox=f'0 0 {w*mm:.7f} {h*mm:.7f}',version='1.1')
    doc=pdf.open()
    page=doc.new_page(width=w*mm,height=h*mm)
    for i,(path,x,y,label) in enumerate(items):
        with pdf.open(path.with_suffix('.pdf')) as src:
            r=src[0].rect
            assert x>=0 and y>=0 and x*mm+r.width<=w*mm+.01 and y*mm+r.height<=h*mm+.01
            page.show_pdf_page(pdf.Rect(x*mm,y*mm,x*mm+r.width,y*mm+r.height),src,0)
        root=ET.parse(str(path.with_suffix('.svg'))).getroot()
        assert np.allclose([r.width,r.height],list(map(float,root.get('viewBox').split()[2:])),atol=.001)
        prefix='item'+str(i)+'_'
        g=ET.SubElement(svg,'{'+sv+'}g',id='p'+str(i),transform=f'translate({mm*x:.7f} {mm*y:.7f})')
        g.set('{'+ink+'}groupmode','layer');g.set('{'+ink+'}label',label)
        for obj in root.iter():
            for k,v in list(obj.attrib.items()):
                if k=='id':obj.set(k,prefix+v)
                elif k.endswith('href') and v.startswith('#'):obj.set(k,'#'+prefix+v[1:])
                elif 'url(#' in v:obj.set(k,v.replace('url(#','url(#'+prefix))
        for obj in list(root):
            if obj.tag!='{'+sv+'}metadata':g.append(obj)
    ET.ElementTree(svg).write(str(base.with_suffix('.svg')),encoding='utf-8',xml_declaration=True)
    doc.save(base.with_suffix('.pdf'),garbage=4,deflate=True)
    doc.close()
def manifest(panel,x,y):
    p=panel.out
    return dict(id=p.name,mm=[x,y,panel.w,panel.h],axes=panel.axes,
        sha256={str(q):sha(q) for q in [t.with_suffix(ext) for t in [panel.raw,panel.over,p] for ext in ['.pdf','.svg']]})
class Panel:
    def __init__(self,key,w,h):
        self.w,self.h=w,h
        self.raw=Path('layers')/(key+'-base')
        self.over=Path('layers')/(key+'-annotations')
        self.out=Path('figures')/key
        self.fig=plt.figure(figsize=(w/25.4,h/25.4))
        self.axes=[]
    def ax(self,x,y,w,h,name,free=False):
        assert x>=0 and y>=0 and x+w<=self.w+.001 and y+h<=self.h+.001,(name,x,y,w,h)
        self.axes.append((name,x,y,w,h))
        a=self.fig.add_axes([x/self.w,1-(y+h)/self.h,w/self.w,h/self.h],label=name)
        if free:
            a.set(xlim=(0,w),ylim=(h,0));a.axis('off')
        return a
    def layer(self,name):return self.ax(0,0,self.w,self.h,name,True)
    def export(self,t,notes):
        write(self.fig,self.raw)
        self.fig=plt.figure(figsize=(self.w/25.4,self.h/25.4))
        if notes:notes(self)
        text(self.layer('Index'),.65,2.52,t,9.7,bold=True)
        write(self.fig,self.over)
        join(self.out,self.w,self.h,[(self.raw,0,0,'Artwork'),(self.over,0,0,'Annotations')])
        preview(self.out.with_suffix('.pdf'))
def assemble(name,w,h,panels,make_panel=Panel):
    defaults()
    for folder in ['layers','figures','lab-notebook']:Path(folder).mkdir(exist_ok=True)
    placements=[]; records=[]
    for t,x,y,u,v,plot,annotation in panels:
        assert not any(min(x+u,l+a)-max(x,l)>.001 and min(y+v,k+b)-max(y,k)>.001 for l,k,a,b in [d['mm'] for d in records])
        p=make_panel(name+t,u,v)
        plot(p)
        p.export(t,annotation)
        placements.append((p.out,x,y,t))
        records.append(manifest(p,x,y))
    dest=Path('figures')/name
    join(dest,w,h,placements)
    preview(dest.with_suffix('.pdf'),1210)
    Path('lab-notebook/'+name+'.json').write_text(json.dumps(dict(size=[w,h],panels=records),indent=1),encoding='utf8')
