from compose import *
os.chdir(Path(__file__).resolve().parents[1])
im=np.array(Image.open('data/ihc.png').convert('RGB'))
roi=im[32:224,256:448]
centres=[32,96,160]
labels=['I','II','III']
cols=['#A04432','#247650','#31588F']
band=roi[88:105]
patches=np.array([roi[80:112,x-16:x+16] for x in centres])
Q=np.quantile(patches.reshape(3,-1,3),[.25,.5,.75],axis=1)
np.savetxt('data/window_quantiles.csv',np.vstack([np.c_[np.full(3,j+1),np.arange(3),Q[:,j,:].T] for j in range(3)]),delimiter=',',header='window,channel_0R_1G_2B,Q1,median,Q3',comments='')
np.savetxt('data/scan.csv',np.c_[np.arange(192),roi[96],np.median(band,0)],delimiter=',',header='x,R,G,B,median_R,median_G,median_B',comments='')
def picture(P,arr,x,y,w,h,key):
    a=P.axis(x,y,w,h,key,True)
    a.imshow(arr,extent=[0,w,h,0],aspect='auto',interpolation='none')
    return P.axis(x,y,w,h,key+' marks',True)
def scale(a,w,n,l):
    mid=w-2-l*w/n/2
    line(a,w-2-l*w/n,w-2.2,w-2,w-2.2,ink,2.8,solid_capstyle='butt')
    line(a,w-2-l*w/n,w-2.2,w-2,w-2.2,'white',1.65,solid_capstyle='butt')
    txt(a,mid,w-5,str(l)+' px',6.4,'white',True,'center',bbox=dict(fc=ink,ec='none',pad=.65,alpha=.85))
def full(P):
    a=picture(P,im,1,7,72,72,'IHC')
    for c,t in [('white',2.2),(ink,.85)]:box(a,36,4.5,27,27,'none',c,t)
    box(a,36,31.5,10,4,ink)
    txt(a,41,33.5,'ROI',6.4,'white',True,'center')
    scale(a,72,512,100)
    txt(P.layer('Dimensions'),73,3,'512 × 512 px',6.6,slate,ha='right')
def detail(P):
    a=picture(P,roi,1,7,72,72,'Region')
    for c,t in [('white',1.55),(ink,.7)]:line(a,0,96.5*.375,72,96.5*.375,c,t,ls=(0,(3,2)))
    for x,t in zip(centres,labels):
        for c,w in [('white',1.9),(ink,.7)]:box(a,(x-16)*.375,30,12,12,'none',c,w)
        box(a,x*.375-2.3,25.4,4.6,4.6,ink)
        txt(a,x*.375,27.7,t,6.7,'white',True,'center')
    scale(a,72,192,32)
    txt(P.layer('Dimensions'),73,3,'192 × 192 px',6.6,slate,ha='right')
def insets(P):
    for j,crop in enumerate(patches):
        a=picture(P,crop,4.5,7+24.5*j,23,23,'Window '+labels[j])
        box(a,0,0,4.4,4.3,ink)
        txt(a,2.2,2.15,labels[j],6.6,'white',True,'center')
        scale(a,23,32,8)
def profile(P):
    b=P.layer('Channel key')
    for i,c in enumerate(cols):
        line(b,79+10*i,3,82+10*i,3,c,1)
        txt(b,83+10*i,3,'RGB'[i],6.7,c,True)
    for j,c in enumerate(cols):
        a=P.axis(13,17+j*13.6,98,12.1,'Channel '+'RGB'[j])
        low,med,hi=np.quantile(band[:,:,j],[.25,.5,.75],axis=0)
        x=np.arange(192)
        for xc in centres:a.axvspan(xc-16.5,xc+15.5,fc='#EDF1F3',lw=0,zorder=-3)
        a.fill_between(x,low,hi,fc=c,alpha=.24,ec='none')
        a.plot(x,roi[96,:,j],c=c,lw=.7)
        a.set(xlim=(-.5,191.5),ylim=(0,255),yticks=[32,224],xticks=[0,32,64,96,128,160,191])
        a.tick_params(labelsize=6.3)
        if j!=2:a.spines['bottom'].set_visible(False);a.set_xticks([])
        else:a.set_xlabel('ROI column (px)')
        if j==1:a.set_ylabel('Intensity (8-bit)',labelpad=1)
        txt(a,193,128,'RGB'[j],7,c,True)
    a=picture(P,band,13,7,98,8.7,'Registered strip')
    for j,x in enumerate(centres):
        box(a,(x-16)*98/192,0,32*98/192,8.7,'none','white',.8)
        txt(a,x*98/192,4.35,labels[j],6.8,'white',True,'center',bbox=dict(fc=ink,alpha=.86,pad=1,ec='none'))
def windows(P):
    b=P.layer('Window index')
    txt(b,6.2,8.4,'1,024 pixels per window',6.6,slate)
    a=P.axis(10,12,40,45,'Quartiles')
    a.set(xlim=(0,255),ylim=(9,0),xticks=[0,64,128,192,255],xlabel='Intensity (8-bit)')
    a.set_yticks([1.5,4.5,7.5],labels)
    a.tick_params(axis='y',length=0)
    a.spines['left'].set_visible(False)
    a.grid(axis='x',lw=.35,c='#C8D3D8')
    for j in range(3):
        if j:line(a,0,j*3,255,j*3,'#BDC9CB',.4)
        for k,c in enumerate(cols):
            y=j*3+.62+.88*k
            lo,m,hi=Q[:,j,k]
            line(a,lo,y,hi,y,c,1.4)
            a.plot(m,y,'o',ms=4.6,mfc=c,mec='white',mew=.52)
            txt(a,266,y,'RGB'[k],6.2,c,True)
            txt(a,325,y,f'{m:g}',6.3,ha='right')
    txt(b,61,8.4,'Median',6.3,ha='right')
assemble('F2',180,147,[('a',0,0,74,80,full,'Colonic glands  ·  FHL2 IHC'),('b',74,0,74,80,detail,'ROI  ·  row 96'),('c',148,0,32,80,insets,'32 × 32 px'),('d',0,80,116,67,profile,'Scan line and local interquartile range'),('e',116,80,64,67,windows,'Window medians and IQRs')])
