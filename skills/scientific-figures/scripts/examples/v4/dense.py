"""Feature-level comparison and set-level diagnostics from the same 24 pairs."""
from observations import *
from scipy.cluster.hierarchy import linkage,leaves_list
from scipy import stats
# A/B/C are fixed blocks of four features. No selection by P value.
pre,post=[M.reshape(N,3,4).mean(-1) for M in (X,Y)]
diff=post-pre
mean=diff.mean(0)
order=leaves_list(linkage(D,method='average',optimal_ordering=True))
ids=np.arange(1,N+1)
omit=(diff.sum(0)-diff)/(N-1)-mean
boot=diff[np.random.default_rng(467).integers(N,size=(10000,N))].mean(1)
ciB=np.quantile(boot,[.025,.975],axis=0)
np.savetxt('data/blocks.csv',np.c_[ids,pre,post,diff,omit],delimiter=',',header='ID,'+','.join(t+u for t in ('pre','post','diff','loo_shift') for u in 'ABC'),comments='')
np.savetxt('data/paired_resamples.csv',boot,delimiter=',',header='A,B,C',comments='')
np.savetxt('data/percentile_interval.csv',np.c_[mean,ciB.T],delimiter=',',header='mean,lower,upper',comments='')
assert max(np.abs(X).max(),np.abs(Y).max())<=4
def twins(p):
    for j,v in enumerate((X,Y)):
        a=frame(p.ax(10+48*j,6,46.7,39.6,['Pre','Post'][j]))
        mesh=a.pcolormesh(v[order].T,cmap=div,vmin=-4,vmax=4,lw=.1,ec='white')
        a.invert_yaxis()
        a.set(xticks=[],yticks=[])
        if j==0:
            a.set_yticks(np.arange(12)+.5,names,fontsize=6.25);a.tick_params(length=0)
        for k in [4,8]:a.axhline(k,lw=.46,c='black')
        a.set_title(['Pre','Post'][j],fontsize=7,pad=2.8)
    c=p.ax(41,47.5,28,1.95,'Feature scale')
    cb=p.fig.colorbar(mesh,cax=c,orientation='horizontal',ticks=[-4,0,4])
    cb.solids.set_rasterized(False);cb.solids.set_edgecolor('face')
    cb.ax.tick_params(length=1.4,labelsize=6.1,pad=1.4)
    text(p.layer('Value units'),39,48.6,'a.u.',6.4,ha='right')
def marker(p):
    a=p.layer('Set annotations')
    for j,k in enumerate('ABC'):
        rect(a,.7,6+j*13.2,2.5,13.2,cols[j],'black',.33)
        text(a,1.95,12.6+13.2*j,k,6.2,ha='center',bold=True)
def boxes(p):
    a=p.ax(10.6,6,59.7,39.6,'Individual differences')
    # Preserve exact x. Resolve collisions by offsetting the categorical axis.
    a.axvline(0,c='black',ls='--',lw=.48)
    for i,v in enumerate(D.T):
        a.boxplot(v,positions=[i],widths=.54,orientation='horizontal',patch_artist=True,manage_ticks=False,showfliers=False,
          boxprops=dict(facecolor=cols[i//4],lw=.54),medianprops=dict(c='black',lw=.86),whiskerprops=dict(lw=.55),capprops=dict(lw=.5))
        offset=np.zeros(N);seen=[]
        for pt in np.argsort(v):
            for t in (0,-.18,.18,-.36,.36):
                if all(((v[pt]-v[u])*.933/.074)**2+((t-offset[u])*.33/.074)**2>=.94 for u in seen):break
            offset[pt]=t
            seen.append(pt)
        a.scatter(v,i+offset,s=2.9,facecolors='white',edgecolors='black',lw=.29,zorder=3)
    a.set(xlim=(-3.2,3.2),xticks=[-3,0,3],ylim=(11.5,-.5),xlabel='Δ (a.u.)')
    a.set_yticks(range(12),names,fontsize=6.25)
    a.tick_params(axis='y',length=0)
def slope(p,j):
    a=p.ax(10.7,5,25,24.4,'Block means')
    for u,v in zip(pre[:,j],post[:,j]):a.plot([0,1],[u,v],c='#999999',lw=.38)
    for k,v in enumerate((pre[:,j],post[:,j])):
        a.scatter(np.full(N,k),v,s=9,fc='white' if k==0 else cols[j],ec='black',lw=.38,zorder=3)
        line(a,k-.2,v.mean(),k+.2,v.mean(),lw=1.18,zorder=4)
    a.set(xlim=(-.31,1.31),ylim=(-2.85,3.12),xticks=[0,1],xticklabels=['Pre','Post'],yticks=[-2,0,2])
    if not j:a.set_ylabel('Set mean (a.u.)')
    a.set_title('ABC'[j],fontsize=7,pad=2,fontweight='bold')
def resample(p,j):
    a=frame(p.ax(10.7,3.3,25,23.5,'Bootstrap means'))
    a.hist(boot[:,j],bins=np.linspace(-1.6,1.6,65),weights=np.full(10000,.01),color=cols[j],edgecolor='black',linewidth=.31)
    a.axvline(mean[j],lw=.76,c=dark[j])
    for v in ciB[:,j]:a.axvline(v,lw=.54,c='black',ls=(0,(3,2)))
    a.set(xlim=(-1.6,1.6),ylim=(0,16),xticks=[-1,0,1],yticks=[0,7,14],xlabel='Mean Δ (a.u.)')
    if not j:a.set_ylabel('Draws (%)')
def influence(p,j):
    a=p.ax(10.7,3,25,22.2,'Change after exclusion')
    a.vlines(ids,0,omit[:,j],lw=.6,color='#646464')
    a.axhline(0,c='black',lw=.53)
    a.scatter(ids,omit[:,j],s=8.2,ec='black',lw=.36,c=cols[j],zorder=3)
    a.set(xlim=(.2,24.8),xticks=[1,12,24],ylim=(-.105,.105),yticks=[-.1,0,.1],xlabel='Omitted ID')
    a.set_yticklabels(['−0.1','0','0.1'])
    if not j:a.set_ylabel('Shift (a.u.)')
def track(p):
    a=p.ax(9.2,5,51,92.2,'Matched set values')
    for i in range(N):
        if i%2==1:a.axhspan(i-.5,i+.5,fc='#F1F1F1',lw=0,zorder=-2)
    a.axvline(0,c='black',lw=.48,ls='--')
    a.hlines(ids-1,diff.min(1),diff.max(1),lw=.54,color='#777777')
    yloc=np.tile((ids-1.)[:,None],(1,3))
    # Small row offsets only where two symbols would hide one another.
    for row,vals in enumerate(diff):
        near=(np.abs(vals[:,None]-vals[None,:])<.16).sum(1)>1
        if near.sum()>1:
            yloc[row,near]+=np.linspace(-.212,.212,near.sum())
            a.vlines(vals[near],row,yloc[row,near],lw=.42,color='#777777')
    for j in range(3):
        a.scatter(diff[:,j],yloc[:,j],s=12,marker=['o','s','^'][j],c=cols[j],lw=.48,ec='black',label='ABC'[j],zorder=3)
    a.set_yticks(range(N),[f'{i:02d}' for i in ids])
    a.tick_params(axis='y',length=0)
    a.set(xlim=(-2.57,2.62),xticks=[-2,-1,0,1,2],ylim=(23.5,-.5),xlabel='Δ (a.u.)')
    a.legend(ncol=3,loc='lower center',bbox_to_anchor=(.48,.992),borderpad=.05,columnspacing=1.55)
    text(p.layer('Row IDs'),7,2.25,'ID',6.3,ha='right')
def regression(p,j):
    xidx,yidx=[(0,1),(0,2),(1,2)][j]
    a=frame(p.ax(11.4,4,29.8,31,'Block association'))
    x,y=diff[:,xidx],diff[:,yidx]
    t,yhat,l,h,r=ci_fit(x,y)
    a.axhline(0,c='#909090',lw=.36,ls=':')
    a.axvline(0,c='#909090',lw=.36,ls=':')
    a.fill_between(t,l,h,color=cols[yidx],alpha=.36,lw=0)
    a.plot(t,yhat,color='black',lw=.77)
    a.scatter(x,y,fc=cols[xidx],ec='black',lw=.49,s=12.5,zorder=3)
    a.set(xlim=(-2.6,2.65),ylim=(-2.6,2.8),xticks=[-2,0,2],yticks=[-2,0,2],
       xlabel='Δ '+'ABC'[xidx]+' (a.u.)',ylabel='Δ '+'ABC'[yidx]+' (a.u.)')
    text(a,.055,.922,'r = %.2f'%r,6.4,transform=a.transAxes)
def matrix(p):
    a=frame(p.ax(8,4,31,31,'Pearson coefficients'))
    q=a.pcolormesh(R,vmin=-1,vmax=1,cmap=div,ec='white',lw=.21)
    a.invert_yaxis()
    for j in [4,8]:a.axvline(j,c='black',lw=.46);a.axhline(j,c='black',lw=.46)
    a.set_xticks([2,6,10],list('ABC'));a.set_yticks([2,6,10],list('ABC'))
    a.tick_params(length=0)
    c=p.ax(12,39.7,23,1.8,'Correlation scale')
    cb=p.fig.colorbar(q,cax=c,orientation='horizontal',ticks=[-1,0,1])
    cb.solids.set_rasterized(False);cb.solids.set_edgecolor('face')
    cb.ax.tick_params(length=1.2,labelsize=6,pad=1.4)
    text(p.layer('r'),9,40.5,'r',6.5)
def part(fn,j):return lambda p:fn(p,j)
assert np.max(post)<3 and np.min(post)>-2.72 and abs(pre).max()<2.72
assert abs(diff).max()<2.45 and abs(omit).max()<.10 and abs(boot).max()<1.60
def limit_check():
    print(diff.min(),diff.max(),pre.min(),pre.max(),post.min(),post.max(),np.abs(omit).max(),np.corrcoef(diff.T))
    print(boot.min(),boot.max(),[np.histogram(b,np.linspace(-1.6,1.6,65))[0].max()/100 for b in boot.T])
limit_check()
items=[('a',0,0,106,55,twins,marker),('b',106,0,74,55,boxes,None)]
items+=[(l,j*39,55,39,36,part(slope,j),None) for j,l in enumerate('cde')]
items+=[('f',117,55,63,107,track,None)]
items+=[(l,j*39,91,39,37,part(resample,j),None) for j,l in enumerate('ghi')]
items+=[(l,j*39,128,39,34,part(influence,j),None) for j,l in enumerate('jkl')]
items+=[(l,j*45,163,45,45,part(regression,j),None) for j,l in enumerate('mno')]
items+=[('p',135,163,45,45,matrix,None)]
assemble('F4',180,208,items)
