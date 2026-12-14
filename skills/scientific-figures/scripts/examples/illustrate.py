from compose import *
os.chdir(Path(__file__).resolve().parents[1])
from matplotlib.transforms import Affine2D
from scipy.special import softmax
from matplotlib.colors import Normalize
def ellipse(a,x,y,w,h,c,edge='none',theta=0,lw=.27,**kw):
    a.add_patch(Ellipse((x,y),w,h,angle=theta,fc=c,ec=edge,lw=lw,**kw))
def path(a,pts,color,edge,lw=.45):
    a.add_patch(PathPatch(MPath(pts,[1]+[4]*(len(pts)-1)),fc=color,ec=edge,lw=lw))
def stroma(a,r,w,h):
    box(a,0,0,w,h,'#FCF1EB')
    for j in range(125):
        x,y=r.uniform(0,w),r.uniform(0,h)
        t=r.uniform(0,6.28)
        v=np.array([np.cos(t),np.sin(t)])
        n=v[::-1]*[-1,1]
        p=np.array([x,y])
        for k in range(2):
            d=p+.4*k*n
            path(a,[d-5*v,d-1.5*v+2*n,d+1.5*v-2*n,d+5*v],'none','#EBCABD',.33)
    for j in range(145):
        x,y=r.uniform(0,w),r.uniform(0,h)
        t=r.uniform(0,180)
        if j%3:
            ellipse(a,x,y,2.4,.65,'#CFABBD',theta=t)
            ellipse(a,x,y,1.42,.49,'#966F91',theta=t)
        else:
            ellipse(a,x,y,1.72,1.57,'#EBD7DC','#CBA6BA',t)
            ellipse(a,x+.12,y,.96,1.08,'#83608A',theta=t)
def gland(a,r,x,y,k,phi,detail=False):
    n=31
    def pt(i,s):
        t=2*np.pi*i/n
        radius=9.7+13.8*s+.93*np.cos(t*3+phi)+.58*np.sin(5*t+phi)+.63*np.cos(2*t)
        return np.array([x,y])+k*np.array([radius*np.cos(t),radius*.94*np.sin(t)])
    for s,c,e in [(1.05,'#C4DBD6','#528A8E'),(1,'#F2C4B4','#8C535C'),(.015,'#FFFBF5','#985563')]:
        a.add_patch(Polygon([pt(i,s) for i in np.linspace(0,n,192)],fc=c,ec=e,lw=.54 if detail else .26))
    for i in range(n):
        j=i+.5
        ang=360*j/n
        gob=(i+int(phi))%3==1
        poly=[pt(i,0),pt(i,.46),pt(i,1),pt(j,1.012),pt(i+1,1),pt(i+1,.46),pt(i+1,0),pt(j,-.023)]
        a.add_patch(Polygon(poly,fc=('#F4D1BE' if gob else ['#EBA994','#EFB5A5','#F4C3AE'][i%3]),ec='#AC6E72',lw=.32 if detail else .17))
        center=pt(j,r.uniform(.71,.81))
        ellipse(a,*center,5.1*k,2.35*k,'#81597B','#634867',ang,.31)
        if detail:
            ellipse(a,*center,4.35*k,1.75*k,'#997096',theta=ang)
            ellipse(a,*center,.73,.73,'#513E64')
            for l in range(6):
                t=pt(i+.12+l*.15,-.03)
                u=pt(i+.12+l*.15,.018)
                line(a,*t,*u,'#994758',.29)
        if gob:
            p=pt(j,.32)
            ellipse(a,*p,7.6*k,2.55*k,'#FFF5DE','#C89086',ang)
            if detail:
                for l in [.13,.24,.35,.45]:ellipse(a,*pt(j,l),1.46*k,1.43*k,'#E3F0E9','#8DBAB4',ang,.2)
        elif detail:
            for l in range(6):
                ellipse(a,*pt(i+r.uniform(.23,.76),r.uniform(.16,.52)),.38,.27,'#CE806E',theta=ang)
def section(P):
    r=np.random.default_rng(121)
    a=P.axis(1,7,40,53,'Connective tissue',True)
    stroma(a,r,40,53)
    a=P.axis(1,7,40,53,'Glands',True)
    for x,y,k in [(1,0,.45),(22,3,.42),(44,10,.46),(-4,26,.48),(19,26,.48),(44,34,.48),(2,49,.45),(26,51,.46)]:
        gland(a,r,x,y,k,r.uniform(0,6))
    a=P.axis(1,7,40,53,'Locator',True)
    for c,w in [('white',2.1),(ink,.73)]:box(a,6,13,26,26,'none',c,w)
    for y,v in [(13,0),(39,53)]:line(a,32,y,42,v,ink,.48,clip_on=False)
    txt(P.layer('Tissue key'),21,64,'Transverse section',6.8,slate,ha='center')
def crypt(P):
    r=np.random.default_rng(305)
    a=P.axis(1,7,55,53,'Lamina propria',True)
    stroma(a,r,55,53)
    a=P.axis(1,7,55,53,'Crypt epithelium',True)
    gland(a,r,27,26,1,2.5,True)
    b=P.layer('Crypt index')
    txt(b,28,33,'Lumen',6.8,ha='center')
    for c,w in [('white',2),(ink,.7)]:box(b,37,22,16.5,20,'none',c,w)
    for y,v in [(22,7),(42,60)]:line(b,53.5,y,58,v,ink,.55,clip_on=False)
    txt(b,28,64,'Epithelial ring',6.8,slate,ha='center')
def cells(P):
    r=np.random.default_rng(36)
    a=P.axis(1,7,53,53,'Basal matrix',True)
    stroma(a,r,53,53)
    box(a,0,0,53,42.1,'#FFF9F3')
    # Basal boundary follows the same curve as individual cell contours.
    def xy(i,t):
        return np.array([6.625*i+1.4*np.sin(np.pi*t)+.6*np.sin(i*2)*t,6+35*t+1.1*np.cos(i*.86)])
    def shape(i,frac,lo,hi,width):
        return [xy(i+frac+width*np.cos(t),lo+(hi-lo)*(.5+.5*np.sin(t))) for t in np.linspace(0,2*np.pi,50)]
    a.add_patch(Polygon([xy(i,1.04) for i in np.linspace(-1,9,64)]+[xy(i,1) for i in np.linspace(9,-1,64)],fc='#8FC1BA',ec=teal,lw=.42))
    a=P.axis(1,7,53,53,'Columnar cells',True)
    for i in range(-1,9):
        gob=i in [1,4,7]
        col=['#F7C7AF','#F9D8C2','#F0AE99','#F4BCA5'][i%4]
        a.add_patch(Polygon([xy(i,t) for t in np.linspace(0,1,28)]+[xy(i+1,t) for t in np.linspace(1,0,28)],fc=col,ec='#A26160',lw=.54))
        a.add_patch(Polygon([xy(i+.02,t) for t in np.linspace(0,1,24)]+[xy(i+.13,t) for t in np.linspace(1,0,24)],fc='white',alpha=.22))
        for j in range(17):
            p=xy(i+j/17,0)
            line(a,*p,*(p-[0,r.uniform(.68,1.32)]),'#AB5E58',.39)
        for j in range(43):
            u=xy(i+r.uniform(.13,.87),r.uniform(.09,.93))
            ellipse(a,*u,r.uniform(.12,.4),.26,'#C17D65',theta=r.uniform(-40,40))
        for j in range(4):
            u=xy(i+r.uniform(.19,.78),r.uniform(.26,.60))
            ellipse(a,*u,.74,2.1,'#EC9E74','#BE6E4A',12,.24)
            for v in [-.47,0,.47]:line(a,u[0]-.19,u[1]+v,u[0]+.19,u[1]+v+.1,'#B56551',.2)
        if gob:
            p=xy(i+.5,.28)
            path(a,[p+[-1,-10],p+[-1,-7],p+[-3.1,-8],p+[-3,-1],p+[-3,10],p+[3,10],p+[2.78,0],p+[2.9,-6],p+[1,-8],p+[1,-10]],'#FFFBE9','#A15B61',.45)
            for j in range(7):
                for k in range(3 if j in [0,6] else 4):
                    u=p+[(k-(1 if j in [0,6] else 1.5))*1.23+r.uniform(-.15,.15),j*1.72-6.1]
                    ellipse(a,*u,1.25,1.54,'#D3EAE3','#82B5AE',0,.22)
                    ellipse(a,*(u-[.14,.22]),.45,.55,'white')
        u=xy(i+.52,r.uniform(.738,.811))
        tilt=r.uniform(-9,12)
        ellipse(a,*(u+[.22,.38]),4.32,8.88,'#D38D86',theta=tilt)
        ellipse(a,*u,4.12,8.55,'#795074','#593E64',tilt,.5)
        ellipse(a,*(u-[.18,.24]),3.54,7.82,'#A77CA0',theta=tilt)
        ellipse(a,*(u+[.36,.28]),1.2,1.85,'#694972',theta=tilt)
        for j in range(18):
            t=r.random()*6.28
            ellipse(a,*(u+[1.47*np.cos(t),3.5*np.sin(t)]),.34,.47,'#6B4F78')
    b=P.layer('Cell labels')
    for x,y,v,t in [(50,13.7,9,'Apical edge'),(32.6,22,19,'Mucin'),(45.6,38,32,'Nucleus'),(49,48.8,45,'Basement\nmembrane'),(49,54,57,'Lamina propria')]:
        for c,l in [('white',1.48),(ink,.47)]:
            b.plot([x,54,56],[y,v,v],c=c,lw=l)
        b.plot(x,y,'o',ms=2.3,mec='white',mew=.35,c=ink)
        txt(b,57,v,t,6.65)
    txt(b,27,64,'Columnar and goblet cells',6.8,slate,ha='center')
H=np.array([[.9,.15,.45,.78,.1,.64],[.3,.86,.7,.12,.42,.3],[.08,.34,.22,.26,.95,.66]])
score=np.array([1.4,.5,-.4])
alpha=softmax(score)
weighted=alpha[:,None]*H
np.savetxt('data/attention.csv',np.c_[score,alpha,H,weighted],delimiter=',',header='logit,weight,'+','.join([t+str(k+1) for t in ['h','weighted_h'] for k in range(6)]),comments='')
def model(P):
    a=P.layer('Tile examples')
    for j,y in enumerate([18,31,44]):
        b=P.axis(1,y-5.5,11,11,'Tile '+str(j+1),True)
        r=np.random.default_rng(10+j)
        box(b,0,0,11,11,'#FBE8DC')
        gland(b,r,*[(4,4,.24),(9,8,.41),(1,3,.37)][j],1.8)
        box(b,0,0,11,11,'none',slate,.7)
        arrow(a,12.5,y,18.6,y)
    a=P.layer('Shared encoder')
    for k,c in enumerate(['#D7E8E4','#A9D5D1','#6FB2B2']):
        x=19+5.6*k
        top=11+3*k
        a.add_patch(Polygon([(x,top),(x+3,top-1),(x+5,top+.2),(x+5,62-top),(x+2,63-top),(x,62-top)],fc=c,ec=slate,lw=.5))
        line(a,x+2,top+1,x+2,63-top,slate,.35)
        line(a,x,top,x+2,top+1,slate,.35)
        line(a,x+2,top+1,x+5,top+.2,slate,.35)
        for v in np.linspace(top+1,63-top,12)[1:-1]:line(a,x+2,v,x+5,v-.8,'white',.34)
    a=P.layer('Toy attention')
    for x,t in [(6,'Tiles'),(27,'Encoder'),(57,'Features'),(83,'Scores'),(105,'Weights'),(134,'Contributions'),(167,'Pooled')]:txt(a,x,8,t,6.9,slate,True,'center')
    cm=LinearSegmentedColormap.from_list('value',['#F0F6EF','#99D3C5','#187E86','#203F66'])
    def vec(x,y,row):
        for i,v in enumerate(row):box(a,x+4.65*i,y-2.6,4.5,5.2,cm(v),slate,.21)
    for j,y in enumerate([18,31,44]):
        arrow(a,36,y,42,y)
        vec(43,y,H[j])
        arrow(a,71.5,y,76,y)
        txt(a,82,y,f'{score[j]:+.1f}',7,ha='center')
        arrow(a,88,y,94,y)
        box(a,95,y-2.5,9.7,5,'#FAEADA')
        box(a,95,y-2.5,9.7*alpha[j],5,'#E49A61')
        txt(a,105.7,y,f'{alpha[j]:.3f}',6.45)
        a.plot([71.5,73,73,117,117],[y,y,y-4.7,y-4.7,y-1.55],c=slate,lw=.52)
        a.plot(73,y,'o',ms=1.8,c=ink)
        ellipse(a,117,y,3.3,3.3,'white',slate,0,.5,zorder=4)
        txt(a,117,y,'×',7.2,ha='center',zorder=5)
        line(a,112.4,y,115.35,y,slate,.52)
        line(a,118.65,y,120,y,slate,.52)
        vec(120,y,weighted[j])
        line(a,148.5,y,151,y,slate,.5)
        line(a,151,y,151,31,slate,.5)
    a.plot(151,31,'o',ms=2.3,c=ink)
    arrow(a,151,31,158,31)
    txt(a,154,28,'Σ',8,ha='center')
    for i,v in enumerate(weighted.sum(0)):
        box(a,159,13+6*i,7,5.5,cm(v),slate,.21)
        txt(a,167,15.75+6*i,f'{v:.2f}',6.8)
    txt(a,1,55,'N = 3',6.7)
    txt(a,57,55,'d = 6',6.7,ha='center')
    txt(a,98,55,'Softmax across tiles',6.6,ha='center')
    for j in range(70):box(a,133+.44*j,54,.5,2,cm(j/69))
    txt(a,131,55,'0',6.3,ha='right');txt(a,165,55,'1',6.3)
assemble('F3',180,126,[('a',0,0,42,67,section,'Colonic mucosa'),('b',42,0,58,67,crypt,'Crypt cross-section'),('c',100,0,80,67,cells,'Epithelial detail'),('d',0,67,180,59,model,'Attention pooling  ·  numerical example')])
