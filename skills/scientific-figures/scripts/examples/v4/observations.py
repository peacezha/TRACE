from studio import *
from scipy import stats
from scipy.cluster.hierarchy import linkage,dendrogram,leaves_list
os.chdir(Path(__file__).resolve().parents[1])
raw=np.loadtxt('data/pairs.csv',skiprows=1,delimiter=',')
X,Y=raw[:,1:13],raw[:,13:]
N=len(X)
D=Y-X
assert D.shape==(24,12) and np.isfinite(D).all()
names=['F%02d'%(i+1) for i in range(12)]
m=D.mean(0);ci=stats.t.ppf(.975,N-1)*stats.sem(D)
p=stats.ttest_rel(Y,X).pvalue;q=stats.false_discovery_control(p)
R=np.corrcoef(D.T)
cols=['#E5A269','#6FB4B9','#AEA3CC']
dark=['#A94D26','#146971','#64518B']
pair=['#87BDD0','#EDAB7C']
div=LinearSegmentedColormap.from_list('balance',['#214971','#398C9F','#A7D8D6','#FAF8F0','#F5C78E','#DF8053','#9B382D'])
def ci_fit(x,y):
    reg=stats.linregress(x,y)
    t=np.linspace(x.min(),x.max(),161)
    pred=reg.intercept+reg.slope*t
    resid=y-reg.intercept-reg.slope*x
    se=np.sqrt(np.sum(resid**2)/(len(x)-2)*(1/len(x)+(t-x.mean())**2/np.square(x-x.mean()).sum()))
    half=stats.t.ppf(.975,len(x)-2)*se
    return t,pred,pred-half,pred+half,reg.rvalue
def statpath():
    np.savetxt('data/feature_stats.csv',np.c_[np.arange(1,13),m,m-ci,m+ci,p,q,(D>0).sum(0)],delimiter=',',header='id,mean,lo,hi,p,bh,positive',comments='')
    np.savetxt('data/pearson.csv',R,delimiter=',')
