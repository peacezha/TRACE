from plate import *
from matplotlib.patches import Polygon,Rectangle,Ellipse,Circle,PathPatch,FancyArrowPatch,FancyBboxPatch
from matplotlib.path import Path as MPath
from matplotlib.colors import LinearSegmentedColormap,to_rgb
import numpy as np,matplotlib.pyplot as plt
from PIL import Image
import os,json
style()
ink='#20303B'; slate='#43586B'; teal='#147780'; rust='#B84D30'
sky='#97D0D2'; peach='#F3AE84'; pale='#E5EFF1'; violet='#675685'
family=['#DD8356','#439CA7','#9589AF']
mpl.rcParams.update({'font.size':7,'text.color':ink,'axes.edgecolor':ink,'axes.labelcolor':ink,'xtick.color':ink,'ytick.color':ink,'xtick.major.pad':2,'ytick.major.pad':2,'axes.labelpad':2,'axes.linewidth':.48,'xtick.major.size':2,'ytick.major.size':2})
def txt(a,x,y,s,size=7,c=ink,b=False,ha='left',**kw):
    return a.text(x,y,s,ha=ha,va='center',color=c,fontsize=size,weight='bold' if b else 'normal',**kw)
def line(a,x,y,u,v,c=ink,lw=.6,**kw):
    return a.plot([x,u],[y,v],c=c,lw=lw,**kw)
def arrow(a,x,y,u,v,c=ink,lw=.65):
    a.add_patch(FancyArrowPatch((x,y),(u,v),arrowstyle='-|>',color=c,lw=lw,mutation_scale=8,shrinkA=0,shrinkB=0))
def box(a,x,y,w,h,c,edge='none',lw=.45,**kw):
    a.add_patch(Rectangle((x,y),w,h,fc=c,ec=edge,lw=lw,**kw))
class Page:
    def __init__(self,w,h):
        self.w,self.h=w,h
        self.fig=plt.figure(figsize=(w/25.4,h/25.4))
        self.rects=[]
    def axis(self,x,y,w,h,name,off=False):
        x+=self.x;y+=self.y
        assert min(x,y)>-.001 and x+w<=self.w+.001 and y+h<=self.h+.001,name
        self.rects.append((self.tag,name,x,y,w,h))
        a=self.fig.add_axes([x/self.w,1-(y+h)/self.h,w/self.w,h/self.h],label=self.tag+' '+name)
        if off:a.set(xlim=(0,w),ylim=(h,0));a.axis('off')
        return a
    def layer(self,name):return self.axis(0,0,self.pw,self.ph,name,True)
    def panel(self,t,x,y,w,h,f,title):
        self.tag,self.x,self.y,self.pw,self.ph=t,x,y,w,h
        f(self)
        a=self.layer('Heading')
        txt(a,.8,3,t,10,b=True)
        txt(a,6.2,3,title,7.6,b=True)
    def save(self,name):
        export(self.fig,Path('figures')/name)
        plt.close(self.fig)
        Path('lab-notebook/'+name+'.json').write_text(json.dumps(self.rects,indent=1))
        im=Image.open('figures/'+name+'.png')
        im.thumbnail((1190,1090))
        im.save('lab-notebook/'+name+'.png')
def assemble(key,w,h,panels):
    page=Page(w,h)
    for t,x,y,u,v,f,title in panels:
        page.panel(t,x,y,u,v,f,title)
        single=Page(u,v)
        single.panel(t,0,0,u,v,f,title)
        single.save(key+t)
    page.save(key)
