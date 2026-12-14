from studio import *
os.chdir(Path(__file__).resolve().parents[1])
im=np.asarray(Image.open('data/ihc.png').convert('RGB'))
assert im.shape==(512,512,3)
roi=im[32:224,256:448]
centres=[32,96,160]
patches=np.stack([roi[80:112,j-16:j+16] for j in centres])
channels=['#A13730','#28855A','#33578F']
labels=['I','II','III']
edges=np.arange(0,257,8)
freq=np.array([[np.histogram(region[:,:,k],edges)[0]/1024*100 for k in range(3)] for region in patches])
np.savetxt('data/frequency.csv',np.c_[edges[:-1],edges[1:]-1,freq.reshape(9,32).T],header='lo,hi,'+','.join(l+'_'+k for l in labels for k in 'RGB'),comments='',delimiter=',',fmt='%.8g')
np.savetxt('data/scan.csv',np.c_[np.arange(192),roi[96]],header='column,R,G,B',comments='',delimiter=',',fmt='%d')
def pic(p,x,y,w,h,arr,name):
    a=p.ax(x,y,w,h,name)
    a.imshow(arr,aspect='auto',interpolation='none',extent=(0,w,h,0))
    a.set(xticks=[],yticks=[])
    frame(a,.55)
def bar(a,x,y,l,n):
    line(a,x-l,y,x,y,'black',2.9)
    line(a,x-l,y,x,y,'white',1.8)
    text(a,x-l/2,y-2.65,f'{n} px',6.1,'white','center',True,bbox=dict(pad=.65,fc='black',ec='none',alpha=.86))
def full(p):pic(p,5,1,71,71,im,'Whole field')
def full_marks(p):
    a=p.layer('ROI and scale')
    for c,lw in [('white',2),('black',.76)]:rect(a,5+256*71/512,1+32*71/512,192*71/512,192*71/512,'none',c,lw)
    bar(a,73,69,100*71/512,100)
def enlarged(p):pic(p,5,1,71,71,roi,'ROI')
def highlight(p):
    a=p.layer('Matched windows')
    for c,lw in [('white',1.6),('black',.54)]:line(a,5,1+96.5*71/192,76,1+96.5*71/192,c,lw,ls=(0,(4,3)))
    for j,x in enumerate(centres):
        for c,lw in [('white',1.8),('black',.66)]:rect(a,5+(x-16)*71/192,1+80*71/192,32*71/192,32*71/192,'none',c,lw)
        text(a,5+x*71/192,1+80*71/192-2.43,labels[j],6.5,ha='center',bold=True,bbox=dict(fc='white',ec='none',pad=1.1))
    bar(a,73,69,32*71/192,32)
def zoom(p):
    for j,arr in enumerate(patches):pic(p,4.6,1+24.5*j,22,22,arr,labels[j])
def ids(p):
    a=p.layer('Crop index')
    for j,l in enumerate(labels):text(a,6.9,3.25+j*24.5,l,6.6,ha='center',bold=True,bbox=dict(fc='white',ec='none',pad=1.15))
    bar(a,25,70,5.5,8)
def scan(p):
    pic(p,13,1,89,7.9,roi[88:105],'Scan strip')
    a=frame(p.ax(13,10.2,89,30.2,'Line scan'))
    for x in centres:a.axvspan(x-16.5,x+15.5,fc='#EEEFF0',lw=0)
    for k,c in enumerate(channels):a.plot(np.arange(192),roi[96,:,k],color=c,lw=.75,label='RGB'[k])
    a.set(xlim=(-.5,191.5),ylim=(0,255),xticks=[0,32,64,96,128,160,191],yticks=[0,64,128,192,255],xlabel='ROI column (px)',ylabel='Intensity (8-bit)')
    a.legend(loc='lower right',ncol=3,columnspacing=1.1,handlelength=1.15,borderpad=.3)
def guide(p):
    a=p.layer('Window boundaries')
    for x,s in zip(centres,labels):
        rect(a,13+(x-16)*89/192,1.15,32*89/192,7.6,'none','white',.78)
        text(a,13+x*89/192,4.9,s,6.35,ha='center',bold=True,bbox=dict(fc='white',ec='none',pad=.85))
def hist(p):
    mx=int(np.ceil(freq.max()/5)*5)
    for j in range(3):
        a=frame(p.ax(11,1+j*13.42,55.5,12.55,'RGB histogram '+labels[j]),.5)
        for k,c in enumerate(channels):
            a.stairs(freq[j,k],edges,fill=True,fc=c,alpha=.17,lw=0)
            a.stairs(freq[j,k],edges,color=c,lw=.67)
        a.set(xlim=(0,256),ylim=(0,mx),yticks=[0,mx-5],xticks=[0,64,128,192,255])
        a.tick_params(length=1.65)
        if j<2:a.set_xticks([])
        else:a.set_xlabel('Intensity (8-bit)')
        if j==1:a.set_ylabel('Pixels (%)')
        text(a,.05,.71,labels[j],6.8,bold=True,transform=a.transAxes)
assemble('F2',180,124,[('a',0,0,76.5,73,full,full_marks),('b',76.5,0,76.5,73,enlarged,highlight),('c',153,0,27,73,zoom,ids),('d',0,74,108,50,scan,guide),('e',108,74,72,50,hist,None)])
