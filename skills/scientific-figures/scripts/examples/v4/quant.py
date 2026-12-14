from observations import *
from matplotlib.patches import Wedge
from scipy.stats import gaussian_kde
statpath()
z=linkage(D,method='average',optimal_ordering=True)
order=leaves_list(z)
np.savetxt('data/heatmap_ids.csv',order+1,fmt='%d')
grid=np.linspace(-3,3,301)
K=np.array([gaussian_kde(v)(grid) for v in D.T])
np.savetxt('data/kde.csv',np.c_[grid,K.T],delimiter=',',header='x,'+','.join(names),comments='')
def heat(p):
    tr=p.ax(11,1.3,72,11.2,'Tree')
    dendrogram(z,ax=tr,no_labels=True,link_color_func=lambda _: 'black')
    for c in tr.collections:c.set_linewidth(.54)
    tr.axis('off')
    a=frame(p.ax(11,13,72,48,'Differences'))
    mat=a.pcolormesh(D[order].T,cmap=div,vmin=-3,vmax=3,ec='white',lw=.16)
    a.invert_yaxis()
    a.set_yticks(np.arange(12)+.5,names)
    a.set_xticks(np.arange(N)+.5,[f'{i+1:02}' for i in order],fontsize=6)
    a.tick_params(length=0)
    for j in [4,8]:line(a,0,j,24,j,lw=.42)
    c=p.ax(57,66.6,25,1.9,'Colour scale')
    cb=p.fig.colorbar(mat,cax=c,orientation='horizontal',ticks=[-3,0,3])
    cb.solids.set_rasterized(False);cb.solids.set_edgecolor('face')
    cb.ax.tick_params(length=1.45,labelsize=6.1,pad=1.5)
    b=p.layer('Axis labels')
    text(b,20,68,'Pair ID',6.8,ha='center')
    text(b,55,68,'Δ (a.u.)',6.7,ha='right')
def sets(p):
    a=p.layer('Row groups')
    for j in range(3):rect(a,1,13+16*j,1.9,16,cols[j],'black',.32)
def ridge(p):
    a=p.ax(3,13,34,48,'KDE and observations')
    peak=K.max()
    for i,k in enumerate(K):
        base=11-i+.15
        shade=np.array(to_rgb(cols[i//4]))*(1-.081*(i%4))
        a.fill_between(grid,base,base+.84*k/peak,fc=shade,lw=0)
        a.plot(grid,base+.84*k/peak,lw=.43,c='black')
        a.vlines(D[:,i],base-.10,base,color='black',lw=.3)
        a.plot(np.median(D[:,i]),base,marker='D',ms=2.5,mec='black',mfc='white',mew=.43)
    a.set(ylim=(0,12),xlim=(-3,3),xticks=[-3,0,3],yticks=[],xlabel='Δ (a.u.)')
    a.spines['left'].set_visible(False)
    a.axvline(0,lw=.42,ls=(0,(2.5,2.5)),color='#555555')
def ridgekey(p):
    b=p.layer('Distribution key')
    for j,l in enumerate('ABC'):
        rect(b,4+j*11,4,3.6,2.45,cols[j],'black',.43)
        text(b,9+j*11,5.25,l,6.7)
    b.plot(6,9.7,marker='D',mec='black',mfc='white',mew=.54,ms=3.3)
    text(b,9,9.7,'Median',6.4)
    for x in [21,21.6,22.7,23]:line(b,x,9,x,10.4,lw=.4)
    text(b,24.5,9.7,'Pairs',6.4)
def forest(p):
    a=frame(p.ax(10,13,36,48,'Paired differences'))
    for j in [4,8]:a.axhline(j,lw=.35,c='#9C9C9C')
    a.axvline(0,ls='--',lw=.49,c='black')
    for i in range(12):
        a.errorbar(m[i],i+.5,xerr=ci[i],ecolor='black',mec='black',mew=.56,fmt='o',ms=4.8,mfc=cols[i//4],capsize=1.9,lw=.61)
    a.set(xlim=(-1.38,1.32),ylim=(12,0),xticks=[-1,0,1],xlabel='Mean Δ (a.u.)')
    a.set_yticks(np.arange(12)+.5,names)
    a.tick_params(axis='y',length=0)
def test(p):
    a=p.layer('Paired t and BH')
    text(a,10,4.9,'Paired t-test, n = 24',6.7)
    text(a,10,9.7,'95% CI',6.5)
    text(a,55,9.7,'BH q',6.5,ha='right')
    for i,v in enumerate(q):text(a,55,15+i*4,f'{v:.3f}',6.3,ha='right')
def chord(p):
    a=p.ax(3,.2,50,49.7,'Pearson network',True)
    a.set(xlim=(-1.36,1.36),ylim=(-1.36,1.36),aspect='equal')
    pos=[]
    for j in range(3):
        centre=90-120*j
        a.add_patch(Wedge((0,0),1.055,centre-55.8,centre+55.8,width=.117,fc=cols[j],ec='black',lw=.5))
        for k in range(4):
            t=np.deg2rad(centre+42-k*28)
            v=np.array([np.cos(t),np.sin(t)])
            pos.append(v*.92)
            text(a,*(v*1.19),names[4*j+k],6.5,ha='center')
    for i,u in enumerate(pos):
        for j,v in enumerate(pos[:i]):
            if abs(R[i,j])<.55:continue
            d=.8-.2*abs(i-j)
            a.add_patch(PathPatch(Path2([u,u*d,v*d,v],[1,4,4,4]),lw=1.65*abs(R[i,j]),ec=dark[i//4],fc='none',alpha=.84))
    for i,v in enumerate(pos):a.plot(*v,'o',ms=3.35,mfc=cols[i//4],mec='black',mew=.47)
    text(a,0,0,'|r| ≥ 0.55',6.35,ha='center')
    np.savetxt('data/arc_xy.csv',pos,delimiter=',')
def paired(p):
    a=p.ax(12,4,33,40,'F01 observations')
    for i in range(N):a.plot([0,1],[X[i,0],Y[i,0]],c='#A0A0A0',lw=.44)
    for k,v in enumerate([X[:,0],Y[:,0]]):
        a.scatter([k]*N,v,s=10,fc=pair[k],ec='black',lw=.39,zorder=4)
        pos=-.41 if k==0 else 1.41
        a.boxplot(v,positions=[pos],widths=.34,whis=1.5,patch_artist=True,boxprops=dict(facecolor=pair[k],edgecolor='black',linewidth=.55),
            medianprops=dict(color='black',lw=1),capprops=dict(lw=.58),whiskerprops=dict(lw=.55),flierprops=dict(marker='o',markersize=2,markeredgewidth=.5))
    a.set(xlim=(-.72,1.72),ylim=(-2.6,4.86),yticks=[-2,0,2,4],ylabel='F01 (a.u.)')
    a.set_xticks([0,1],['Pre','Post'])
def pairednote(p):
    a=p.layer('F01 paired t')
    y=4+40*(4.86-4.03)/7.46
    for x in [21.74,35.26]:line(a,x,y,x,y+1.05,lw=.55)
    line(a,21.74,y,35.26,y,lw=.55)
    text(a,28.5,y-2.15,'q = %.4f'%q[0],6.4,ha='center')
def scatter(p):
    x,y=D[:,:2].T
    a=p.ax(12,10,46,34,'OLS')
    a.set(xlabel='Δ F01 (a.u.)',ylabel='Δ F02 (a.u.)',xlim=(-1.9,2.6),ylim=(-1.9,2.8))
    t,f,lo,hi,r=ci_fit(x,y)
    a.fill_between(t,lo,hi,fc='#B6DADD',lw=0)
    a.plot(t,f,c='#1B656C',lw=.81)
    a.scatter(x,y,s=13,fc=cols[1],ec='black',lw=.43,zorder=4)
    np.savetxt('data/ols.csv',np.c_[t,f,lo,hi],header='x,y,lo,hi',comments='',delimiter=',')
    text(a,.055,.90,f'r = {r:.2f}',6.7,transform=a.transAxes)
    text(a,.055,.78,f'n = {N}',6.55,transform=a.transAxes)
    for v,lim,loc,j in [(x,a.get_xlim(),[12,2.5,46,6.4],0),(y,a.get_ylim(),[59,10,7.4,34],1)]:
        b=p.ax(*loc,'Marginal '+'xy'[j],True)
        g=np.linspace(*lim,200);d=gaussian_kde(v)(g)
        if j==0:
            b.set(xlim=lim,ylim=(0,d.max()*1.08))
            b.fill_between(g,0,d,color=cols[1],ec='black',lw=.5)
        else:
            b.set(ylim=lim,xlim=(0,d.max()*1.08))
            b.fill_betweenx(g,0,d,color=cols[1],ec='black',lw=.5)
def loofit(p):
    a=p.ax(11,4,33,40,'Jackknife')
    loo=(D[:,0].sum()-D[:,0])/(N-1)
    a.axhline(m[0],color='black',lw=.53,ls='--')
    a.scatter(np.arange(1,25),loo,s=11,fc=cols[2],ec='black',lw=.5)
    a.set(xticks=[1,12,24],xlim=(0,25),xlabel='Pair ID',ylabel='Mean Δ (a.u.)')
assemble('F1',180,128,[('a',0,0,84,74,heat,sets),('b',84,0,39,74,ridge,ridgekey),('c',123,0,57,74,forest,test),('d',0,75,56,53,chord,None),('e',56,75,50,53,paired,pairednote),('f',106,75,74,53,scatter,None)])
