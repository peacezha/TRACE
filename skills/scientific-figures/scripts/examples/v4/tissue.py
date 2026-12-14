from vectorart import *
os.chdir(Path(__file__).resolve().parents[1])
rng=np.random.default_rng(9026)
u=rng.uniform
def vec(t):return np.array([cos(t),sin(t)])
def rotated(c,x,y,t):return c+vec(t)*x+vec(t+pi/2)*y
def speck(a,p,r,c):
    a.oval(*p,r*1.2,r,c)
def nucleus(a,o,w,h,t=0,fine=False):
    phase=u(0,6.28)
    pts=[rotated(o,w*.5*cos(k)*(1+.04*sin(k*3+phase)),h*.5*sin(k)*(1+.04*cos(k*3+phase)),t) for k in np.arange(12)*pi/6]
    outline=smooth(pts)
    a.draw(outline,radial(*(o-[.11*w,.13*h]),.63*h,'#C4AEC8','#997DA8','#574269'),'#4A3457',min(.17,w*.04))
    a.clip(outline)
    for j in range(11 if not fine else 52):
        ph=u(0,pi*2);d=u(.34,.5) if j%3 else u(0,.44)
        v=rotated(o,d*w*cos(ph),d*h*sin(ph),t)
        a.oval(*v,w*u(.036,.1),w*u(.04,.11),rng.choice(['#634674','#A890B9','#806294','#D4BDD4']),t=ph)
    if fine:
        a.curve([rotated(o,-.41*w,.12*h,t),rotated(o,-.39*w,-.21*h,t),rotated(o,-.15*w,-.44*h,t)],'#DBCADC',.123)
    q=rotated(o,w*u(-.12,.12),h*u(-.18,.13),t)
    a.oval(*q,w*.265,w*.318,radial(*(q-w*.057),w*.23,'#9676A7','#533C6B','#3C294E'))
    a.unclip()
def fibres(a,x,y,w,h,num):
    a.draw(rectangle(x,y,w,h),linear(x,y,x,y+h,'#F3D5CE','#FCEAE0','#FAF0E7'))
    for i in range(num):
        c=np.array([u(x,x+w),u(y,y+h)])
        t=u(-.7,.7)
        v=vec(t)*u(3,9);z=vec(t+pi/2)
        path=np.array([c-v*1.4,c-.63*v+z*u(-2,2),c+z*u(-2,2),c+.69*v+z*u(-2,2),c+1.48*v])
        col=rng.choice(['#D99A94','#E8AAA1','#F0B5A9','#CE8E83'])
        for j in range(4):
            a.curve(path+z*.21*j+rng.normal(0,.08,path.shape),mix('#FFF7EC',col,u(.32,.82)),u(.04,.13))
    for i in range(num//2):
        t=u(-.99,.99)
        c=np.array([u(x,x+w),u(y,y+h)]);v=vec(t);z=vec(t+pi/2)
        if i%3==0:
            a.oval(*c,2.4,2.5,'#EfCED1','#D49D9F')
            nucleus(a,c+v*.18,1.6,1.7,t)
        else:
            a.draw(smooth([c-4.2*v+z*.6,c-.4*v-.67*z,c+4.2*v-.6*z,c+.4*v+.65*z]),'#D9A0AE','#A57288',.058)
            a.oval(*c,2.64,.79,'#805575','#684566',t)
def goblet(a,center,w,h,t=0,large=False):
    def pos(x,y):return rotated(center,w*x,h*y,t)
    shape=smooth([pos(x,y) for x,y in [(-.18,-.5),(-.23,-.32),(-.47,-.10),(-.47,.18),(-.27,.43),(.03,.5),(.3,.42),(.47,.19),(.47,-.15),(.23,-.35),(.18,-.5)]])
    a.draw(shape,linear(*pos(-.5,0),*pos(.5,0),'#8FBBB8','#EEF8E9','#F4F7D9','#A8CDC2'),'#769B97',.14 if large else .085)
    a.clip(shape)
    n=8 if large else 5
    for i in range(n):
        for j in range(5 if large else 3):
            width=(w/(4.2 if large else 2.6))*u(.83,1.24)
            x=(j-(2 if large else 1)+u(-.27,.27))/(4.55 if large else 3)
            y=(i+.5+u(-.25,.25))/n-.5
            c=pos(x,y)
            base=rng.choice(['#A8CFCA','#95C3BD','#BBD7C9','#B6D2BE'])
            a.oval(*c,width,width*1.13,radial(*(c-.22*width),.82*width,'#FFFFF5','#D1EADF',base),'#80A9A5',t,.07 if large else .038)
            if large:a.oval(*(c-.21*width),width*.26,width*.18,'#FFFFFF',t=t-.49)
    a.unclip()
def ring(P):
    a=P.art=Art(P.raw,P.w,P.h)
    a.group('Stromal fibres')
    a.clip(rectangle(5,1,63,69))
    fibres(a,5,1,63,69,114)
    a.unclip()
    a.group('Pericryptal matrix')
    center=np.array([36,35])
    def pos(k,t):
        v=2*pi*k/36
        r=12.5+16*t+(1.2-.44*t)*sin(3*v+.94)+.75*sin(5*v-.72)+.47*cos(7*v+1.5*t)
        return center+[.969*r*cos(v)+1.1*t,1.052*r*sin(v)+.62*cos(2*v)]
    def circ(t):return smooth([pos(i,t) for i in np.arange(0,36,.4)])
    for r,c in [(1.068,'#D5A7A0'),(1.048,'#D3DDD0'),(1.03,'#8EB3AA'),(1.008,'#E1E9D6'),(.99,'#C98579')]:
        a.draw(circ(r),c,'#7C7873' if r==1.048 else None,.12)
    a.draw(circ(.15),radial(35,35,16,'#FFFDF4','#FBF9ED','#BCDCD6'))
    a.group('Columnar cells')
    args=[]
    for i in range(36):
        j=i+.5
        v=pos(j,1)-pos(j,0);t=np.arctan2(v[1],v[0])-pi/2
        g=i in (1,4,6,9,12,15,16,19,22,24,28,31,34)
        ca=rng.choice(['#F0B393','#F2C6A4','#EDB6A3','#F4C3A8','#ECA694'])
        if g:ca='#F8D9B6'
        def edge(v,k):return pos(v+.052*sin(v*4)*sin(k*pi),k)
        pts=[edge(i,0),edge(i,.32),edge(i,.64),edge(i,.97),pos(i+.35,1),pos(i+.7,1),edge(i+1,.98),edge(i+1,.64),edge(i+1,.32),edge(i+1,0),pos(j,-.024)]
        a.draw(smooth(pts,tension=.54),linear(*pos(j,0),*pos(j,1),'#C97760',ca,mix(ca,'#FFF2D8',.53),ca,'#B97777'),'#9D625F',.125)
        a.curve([pos(i+.16,k) for k in [.06,.29,.65,.89]],'#FFDEBC',.076)
        for l in range(10):
            p=pos(i+(l+.5)/10,-.025)
            lineend=p-v*u(.021,.041)
            a.curve([p,lineend],'#9C534C',.09)
        for l in range(10):
            speck(a,pos(i+u(.18,.82),u(.11,.56)),u(.08,.26),'#DB8166')
        if g:goblet(a,pos(j,.295),2.23,8.4,t)
        args.append((pos(j,u(.70,.812)),u(1.97,2.53),u(4.4,5.56),t+u(-.17,.17)))
    a.group('Nuclei')
    for arg in args:nucleus(a,*arg)
    a.group('Section boundary')
    a.draw(rectangle(5,1,63,69),None,'#000000',.17)
def organelle(a,o,t):
    a.oval(*o,1.14,3.2,radial(*(o-.43),2.37,'#FFE4AC','#EBA36F','#C76953'),'#A9634C',t,.107)
    pts=[rotated(o,x,y,t) for x,y in [(-.24,-1.1),(.26,-.82),(-.29,-.45),(.28,-.05),(-.27,.29),(.27,.71),(-.08,1.04)]]
    a.curve(pts,'#B26049',.109)
def epithelium(P):
    a=P.art=Art(P.raw,P.w,P.h)
    a.group('Connective tissue')
    a.clip(rectangle(5,1,82,69));fibres(a,2,43,85,27,69);a.unclip()
    # Shared interfaces prevent gaps at the sides of neighboring cells.
    loc=np.array([-9,.4,10.9,22.3,33,45.7,55.3,67.5,78.2,89,99])
    def top(x):return 12+2.0*sin(x*.08)+.9*sin(x*.145-1.2)
    def base(x):return 53+2.5*sin(x*.116+1.35)+1.3*cos(x*.05)
    def pt(i,t):
        x0=loc[i];x=x0+2.2*sin(pi*t+i*.17)+1.35*sin(2*pi*t+i*.86)+1.3*t*np.sin(i)
        return np.array([x,top(x)*(1-t)+base(x)*t])
    def within(i,q,t):return pt(i,t)*(1-q)+pt(i+1,t)*q
    a.group('Basal lamina')
    a.clip(rectangle(5,1,82,69))
    xs=np.linspace(-4,96,100)
    a.draw(smooth([[-6,-2],[99,-2]]+[[v,base(v)+1.75] for v in xs[::-1]],tension=.2),'#E0A393')
    for off,col,lw in [(1.46,'#985F59',1.61),(1.32,'#71A198',1.39),(1.28,'#A9C8B6',.72),(.86,'#CEF0D9',.26)]:
        a.curve([[v,base(v)+off] for v in xs],col,lw)
    a.unclip()
    a.group('Luminal mucus')
    a.clip(rectangle(5,1,82,69))
    a.draw(rectangle(2,1,85,18),linear(2,1,2,17,'#FFFDF6','#F3F4DD','#CBE6DE','#ACCFC1'))
    for i in range(18):
        y0=u(-7,-1)
        a.curve([(x,top(x)+y0+.5*sin(.3*x+i)+.46*cos(.5*x+i)) for x in xs[::2]],rng.choice(['#EFF6E6','#C8E3D8','#D6E8D7']),u(.09,.21))
    a.unclip()
    args=[]
    for i in range(1,9):
        g=i in [2,5,7]
        a.group('Goblet cell '+str(i) if g else 'Absorptive cell '+str(i))
        a.clip(rectangle(5,1,82,69))
        wall=smooth([pt(i,t) for t in np.linspace(.012,.99,14)]+[within(i,.31,1.014),within(i,.72,1.015)]+[pt(i+1,t) for t in np.linspace(.99,.012,14)]+[within(i,.77,-.008),within(i,.39,-.016)],tension=.57)
        mid=within(i,.5,.5)
        bright=rng.choice(['#FFD9B6','#FBD8C1','#FFCEB0','#FBCBB2'])
        shade='#D18A7D' if not g else '#D59485'
        a.draw(wall,linear(*within(i,.5,0),*within(i,.5,1),'#CA785C',bright,bright,'#F3BA9E','#CB7B72'),'#8F544D',.17)
        a.clip(wall)
        # Curvilinear edge shading follows the actual intercellular interfaces.
        for side in [0,1]:
            for step in range(13):
                fraction=(.32 if side==0 else .45)*(1-step/13)
                s0=side
                s1=side+(1-2*side)*fraction
                c='#903D44'
                verts=[within(i,s0,t) for t in np.linspace(.004,.999,16)]+[within(i,s1*sin(t*pi)**.7+side*(1-sin(t*pi)**.7),t) for t in np.linspace(.999,.004,16)]
                a.draw(smooth(verts,tension=.78),c,opacity=(.028 if side==0 else .048))
        for k in range(10):
            dx=u(.02,.98)
            a.curve([within(i,dx+u(-.05,.05),t) for t in np.linspace(.07,.93,9)],mix(bright,'#D38A75',.51),u(.04,.105))
        for k in range(110):
            o=within(i,u(.056,.96),u(.03,.985))
            speck(a,o,u(.059,.32),rng.choice(['#CE7868','#FBE0B7','#FFE5CB','#C9735B']))
        for k in range(4):
            o=within(i,[.24,.63,.32,.74][(k+i)%4],[.201,.31,.427,.58][k]+u(-.058,.058))
            organelle(a,o,u(-.76,.76))
        # Folded intracellular membranes
        for k in range(4):
            o=within(i,.48+.088*cos(i),.477+.063*sin(i*3.7))+[0,.56*k]
            a.curve([o+[-2.64,.16],o+[-1.6,-.52],o+[.4,-.07],o+[1.7,.15],o+[2.4,-.21]],'#B96762',.22)
        o=within(i,.51,u(.68,.78) if not g else u(.773,.806))
        for k in range(3):
            a.curve([o+[-2,-6.2-k*.47],o+[1.8,-5.9-k*.47],o+[3.3,-3.8-k*.47]],'#E58C72',.18)
        if g:
            goblet(a,within(i,.49,.30),[0,0,9.25,0,0,8.8,0,9.15][i],23.6,[0,0,-.04,0,0,-.11,0,.095][i],True)
        w=u(4.3,5.44);h=u(9.45,11.5) if not g else u(7.2,9.05)
        args.append(o)
        nucleus(a,o,w,h,u(-.18,.2),True)
        a.unclip()
        for k in range(31):
            x=(k+.3)/31
            v=within(i,x,0)
            if g and .32<x<.67:continue
            v[1]-=.56*sin(np.pi*x)
            topv=v+[u(-.29,.29),u(-2.1,-1.44)]
            a.curve([v,topv],'#A64D41',.23)
            a.curve([v+[.03,-.03],topv+[.03,.09]],'#F5B680',.108)
        for d in [.019,.04,.065]:a.oval(*pt(i,d),.64,.29,'#74445A')
        a.unclip()
    a.group('Capillary')
    outer=smooth([(10,64),(14,59.7),(20,58),(27,57.5),(34,58.5),(38,61.5),(32,64),(23,65.8),(16,66)])
    a.draw(outer,linear(19,57,19,66,'#B46A74','#F7BBA7','#E78783','#AB5963'),'#9F5F62',.15)
    a.draw(smooth([(11,64),(15,60.6),(22,58.7),(29,58.6),(35,59.7),(36,61.8),(27,63.96),(19,64.8)]),'#FFF0DD','#A56A6C',.116)
    a.oval(17,59.8,5,1.27,'#916484','#764D67',-.29,.1)
    a.oval(30.6,63.92,4.1,1.18,'#916484','#764D67',-.24,.1)
    for x,y,t,ht in [(15.4,62.84,-.46,2.2),(20.1,61.5,-.8,3.3),(24.5,61.15,.48,3.8),(29,60.6,-.1,2.7),(33.1,61.2,.4,2.25)]:
        a.oval(x,y,4.1,ht,radial(x-.28,y-.25,2.4,'#E8876E','#D95345','#A23439'),'#9A4239',t,.094)
        a.oval(x-.1,y-.09,1.89,.47*ht,'#EE9881','#C7554F',t,.09)
        a.oval(x-.81,y-.29*ht,.84,.28,'#FDC3A0',t=t-.2)
    a.group('Boundary')
    a.draw(rectangle(5,1,82,69),None,'#000000',.17)
    P.leaders=[(83,top(83)-1.,6.2,'Apical edge'),(*within(7,.48,.32),24,'Mucin'),(*args[7],40,'Nucleus'),(77,base(77)+1,53,'Basement\nmembrane'),(76,63,64,'Lamina\npropria')]
def markRing(p):
    a=p.layer('Position')
    text(a,36,35,'Lumen',6.65,ha='center')
    for c,w in [('white',1.65),('black',.61)]:
        rect(a,47,22,18,25,'none',c,w)
        line(a,65,22,69,5,c,w)
        line(a,65,47,69,68,c,w)
def markCell(p):
    a=p.layer('Anatomy')
    line(a,0,5,5,5,lw=.61);line(a,0,68,5,68,lw=.61)
    for x,y,v,s in p.leaders:
        for c,w in [('white',1.35),('black',.5)]:
            a.plot([x,88.6,90.3],[y,v,v],color=c,lw=w)
        a.plot(x,y,'o',ms=2.15,mfc='black',mec='white',mew=.38)
        text(a,91,v,s,6.6)
assemble('F3',180,71,[('a',0,0,69,71,ring,markRing),('b',69,0,111,71,epithelium,markCell)],DrawingPanel)
