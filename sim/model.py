"""Quasi-static ankle model (right leg, mm, N). X medial, Y up, Z anterior.
Rigid bones from BodyParts3D; tibia fixed; foot moves as one body. Ligaments are tension-only springs between
attachment points placed at published distances from bony landmarks; bones touch through a rest-gap ("cartilage") contact.
Stiffness, slack and loads are assumed round values. The ORDER of failure is imposed (Lauge-Hansen SER 1-4), not predicted.
Run: BP3D=<folder of FMA*.stl> python3 model.py   prints the checks;   python3 bake.py   writes ../ankle-data.js"""
import os
import numpy as np, trimesh
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Ro
from scipy.optimize import least_squares
from scipy.ndimage import map_coordinates
D=os.environ.get('BP3D','BodyParts3D/assets/BodyParts3D_data/stl')+'/FMA%s.stl'
B=dict(tibia=24477,fibula=24480,talus=24482,calc=24497,nav=24500,cub=24528)
M={}
for k,v in B.items():
    m=trimesh.load(D%v); m.apply_transform(np.array([[1,0,0,0],[0,0,1,0],[0,-1,0,0],[0,0,0,1.]])); M[k]=m
P=np.array
snap=lambda b,p: trimesh.proximity.closest_point(M[b],[p])[0][0]
# ---- landmarks
tip=M['fibula'].vertices[M['fibula'].vertices[:,1].argmin()]
mtip=M['tibia'].vertices[M['tibia'].vertices[:,1].argmin()]
ALc=snap('tibia',(-97,70,73)); PLc=snap('tibia',(-90,69,41))
# ---- ligaments: name -> (bodyA, bodyB, centreA, centreB, spread dir A, B, half width, stiffness N/mm, strands)
def up(b,p,o,d): # surface point nearest p, moved to literature distance d from landmark o
    p=P(p,float)
    for _ in range(30):
        p=snap(b,p); v=p-o; p=o+v/np.linalg.norm(v)*d
    return snap(b,p)
Y=P([0,1.,0])
def band(b,c,d,w,n): return [snap(b,c+P(d,float)*s) for s in np.linspace(-w,w,n)]
L={}
def lig(n,a,b,ca,cb,da,db,w,k,m=3): L[n]=dict(a=a,b='calc' if b in('talus','nav') else b,A=P(band(a,ca,da,w,m)),B=P(band(b,cb,db,w,m)),k=k/m)  # foot moves as one body
lig('AITFL','tibia','fibula',up('tibia',(-92,77,76),ALc,9.3),up('fibula',(-102,69,64),tip,30.5),(.4,.9,0),(0,1,0),4,80)
lig('PITFL','tibia','fibula',up('tibia',(-88,76,40),PLc,8.0),up('fibula',(-101,66,41),tip,26.3),(.4,.9,0),(0,1,0),4,100)
lig('IOL','tibia','fibula',snap('tibia',(-97,88,57)),snap('fibula',(-101,84,54)),(0,1,0),(0,1,0),7,230,4)
lig('ATFL','fibula','talus',up('fibula',(-104,53,61),tip,13.8),snap('talus',(-94,54,70)),(0,1,0),(0,1,0),3,140)
lig('CFL','fibula','calc',up('fibula',(-105,45,51),tip,5.3),snap('calc',(-95,24,33)),(0,0,1),(0,0,1),2.5,130)
lig('PTFL','fibula','talus',snap('fibula',(-98,48,45)),snap('talus',(-82,48,34)),(0,1,0),(0,1,0),2.5,160)
lig('dPTT','tibia','talus',snap('tibia',(-62,64,54)),snap('talus',(-60,54,47)),(0,0,1),(0,0,1),4,230)
lig('dATT','tibia','talus',snap('tibia',(-58,61,69)),snap('talus',(-61,54,75)),(0,0,1),(0,0,1),2.5,90)
lig('TNL','tibia','nav',snap('tibia',(-54,66,73)),snap('nav',(-58,53,92)),(0,.7,.7),(0,1,0),3,60)
lig('TCL','tibia','calc',snap('tibia',(-54,62,65)),snap('calc',(-58,43,56)),(0,0,1),(0,0,1),3.5,90)
ys=np.linspace(102,330,8); A=[];Bb=[]
for y in ys:
    sf=M['fibula'].section([0,1,0],[0,y,0]).vertices.mean(0); a=snap('tibia',sf); A.append(a); Bb.append(snap('fibula',a))
L['IOM']=dict(a='tibia',b='fibula',A=P(A),B=P(Bb),k=40.)
SLACK=dict(dATT=.15,dPTT=.08,TNL=.05,TCL=.03,IOL=.08)   # assumed slack at neutral, fraction of length
for n,l in L.items(): l['D']=np.linalg.norm(l['A']-l['B'],axis=1); l['L0']=l['D']*(1.005+SLACK.get(n,0))
DELT=['dPTT','dATT','TNL','TCL']
# ---- signed distance grids
class SDF:
    def __init__(s,b,lo,hi,h=1.):
        s.lo=P(lo,float);s.h=h;s.n=((P(hi)-s.lo)/h).astype(int)+1
        g=np.stack(np.meshgrid(*[np.arange(n)*h for n in s.n],indexing='ij'),-1).reshape(-1,3)+s.lo
        p,f=trimesh.sample.sample_surface(M[b],600000,seed=2);k=(p>s.lo-15).all(1)&(p<P(hi)+15).all(1);p,f=p[k],f[k]
        d,i=cKDTree(p).query(g); sg=np.sign(((g-p[i])*M[b].face_normals[f[i]]).sum(1)); s.g=(d*sg).reshape(s.n)
    def __call__(s,p): return map_coordinates(s.g,((p-s.lo)/s.h).T,order=1,mode='nearest')
St=SDF('tibia',(-112,52,30),(-42,135,95)); Sf=SDF('fibula',(-125,33,32),(-85,135,75))
def contact(b,S,lo,hi,n,cap):
    p,_=trimesh.sample.sample_surface(M[b],200000,seed=3); p=p[(p>lo).all(1)&(p<hi).all(1)]; d=S(p); p,d=p[d<cap],d[d<cap]
    k=np.random.default_rng(0).permutation(len(p))[:n]; return p[k],np.maximum(d[k],0.0)   # rest gap = cartilage: conforming at rest
Tt=contact('talus',St,(-112,45,30),(-42,75,95),900,9); Tf=contact('talus',Sf,(-112,36,32),(-85,72,75),500,9)
Ft=contact('fibula',St,(-112,66,35),(-88,110,72),350,5)
c_t=np.where(Tt[1]<4,Tt[1],4*0+3.0); c_f=np.where(Tf[1]<4.5,Tf[1],3.0); c_s=np.where(Ft[1]<2.5,Ft[1],1.0)
KC=9.
cen=dict(calc=P([-78.,55,58]),fibula=P([-102.,68,52]),distal=P([-103.,60,52]))
def T(q,c): R=Ro.from_rotvec(q[3:]).as_matrix(); return lambda p:(p-c)@R.T+c+q[:3], lambda p:(p-c-q[:3])@R+c
F0=P([-88.,0,176])-P([-72.,0,12]); F0/=np.linalg.norm(F0)   # foot axis: heel to 2nd metatarsal head
def twist(r):   # heading change of the foot axis / rotation about the vertical; + = external (right leg)
    v=Ro.from_rotvec(r).apply(F0); return np.degrees(np.arctan2(-v[0],v[2])-np.arctan2(-F0[0],F0[2]))
flexa=lambda r:np.degrees(np.arcsin(np.clip(Ro.from_rotvec(r).apply(F0)[1],-1,1)))      # + = dorsiflexion
head=snap('fibula',(-112,375,48))
# ---- fracture plane: anteroinferior -> posterosuperior oblique
Fa,Fp=P([-102.,70,66]),P([-103.,97,41]); d=Fp-Fa; Fn=np.cross(d,[1.,0,-.25]); Fn/=np.linalg.norm(Fn); Fn*=np.sign(Fn[1])  # points to proximal side
def solve(cut=(),er=None,fl=0.,torque=None,frac=False,x0=None,axial=400.,lat=0.):
    """tibia fixed. cut: ligament names removed; er: prescribed foot external rotation, or torque (Nm)."""
    fp=[]
    if frac:
        s=M['fibula'].section(Fn,(Fa+Fp)/2).vertices; fp=s[::max(1,len(s)//24)]
        inner=(s.mean(0)+(fp-s.mean(0))*.5); fp=np.vstack([fp,inner])
    def res(x,full=False):
        q=dict(calc=x[:6],fibula=x[6:12],distal=x[12:18] if frac else x[6:12])
        t,ti=T(q['calc'],cen['calc']); f,fi=T(q['fibula'],cen['fibula']); g,gi=T(q['distal'],cen['distal']) if frac else (f,fi)
        W=dict(tibia=lambda p:p,calc=t); r=[];st={}
        for n,l in L.items():
            soft=.02 if n in cut else 1.   # torn: only the soft-tissue envelope is left
            use=np.ones(len(l['L0']),bool)
            if frac and n=='IOL': use=(l['B']-(Fa+Fp)/2)@Fn>0   # strands below the fracture tear with it
            def pt(b,p):
                if b!='fibula': return W[b](p)
                if not frac: return f(p)
                lo=((p-(Fa+Fp)/2)@Fn<0)[:,None]; return np.where(lo,g(p),f(p))
            e=np.linalg.norm(pt(l['a'],l['A'])-pt(l['b'],l['B']),axis=1)-l['L0']; st[n]=np.where(use,e/l['L0'],0)
            r.append(np.sqrt(l['k']*soft)*np.where(use,1,np.sqrt(.02))*np.where(e>0,e,.02*e))
        p=t(Tt[0]); r.append(np.sqrt(KC)*np.maximum(c_t-St(p),0)*1)
        r.append(np.sqrt(KC)*np.maximum(c_f-Sf(gi(t(Tf[0]))),0))
        if frac:
            lo=(Ft[0]-(Fa+Fp)/2)@Fn<0; p=np.where(lo[:,None],g(Ft[0]),f(Ft[0]))
        else: p=f(Ft[0])
        r.append(np.sqrt(KC)*np.maximum(c_s-St(p),0))
        r.append(np.sqrt(300)*(f(head)-head)); r.append(np.sqrt(2.e3)*x[9:12]*[1,0,1])
        if frac:
            a=g(fp);b=f(fp);R=Ro.from_rotvec(x[9:12]).apply(Fn);dn=(a-b)@R
            r.append(np.sqrt(40)*np.maximum(dn,0)); r.append(np.sqrt(.5)*(a-b).ravel())   # surfaces cannot interpenetrate; weak periosteum
        c=q['calc']; k=.5
        r.append([np.sqrt(k)*(c[1]-axial/k)*1.] if axial else [0.])
        r.append([np.sqrt(k)*(-c[0]-lat/k)*1.])
        r.append([30*(flexa(c[3:])-fl)])
        if er is not None: r.append([60*(twist(c[3:])-er)])
        else: kt=.02; r.append([np.sqrt(kt)*(twist(c[3:])-torque*1000*np.pi/180/kt)])
        v=np.concatenate([np.ravel(a) for a in r]); return (v,st) if full else v
    x0=np.zeros(18 if frac else 12) if x0 is None else x0
    if frac and len(x0)==12:
        f,_=T(x0[6:12],cen['fibula']); x0=np.r_[x0,f(cen['distal'])-cen['distal'],x0[9:12]]
    o=least_squares(res,x0,method='trf',x_scale=np.tile([1,1,1,.03,.03,.03],len(x0)//6),max_nfev=80,bounds=(x0-np.tile([6,6,6,.3,.3,.3],len(x0)//6),x0+np.tile([6,6,6,.3,.3,.3],len(x0)//6)),xtol=1e-6,ftol=1e-7)
    return o.x,res(o.x,True)[1]
def pen(x):   # smallest bone-to-bone clearance (mm)
    t,_=T(x[:6],cen['calc']); g=x[12:18] if len(x)>12 else x[6:12]; c=cen['distal'] if len(x)>12 else cen['fibula']; _,gi=T(g,c)
    return St(t(Tt[0])).min(),Sf(gi(t(Tf[0]))).min()
def desc(x,st):
    f=x[12:18] if len(x)>12 else x[6:12]; c=cen['distal'] if len(x)>12 else cen['fibula']; g,_=T(f,c); m=g(P([[-103.,72,52]]))[0]-P([-103.,72,52])
    s={n:round(float(v.max())*100,1) for n,v in st.items()}
    return f"foot ER {twist(x[3:6]):5.1f} flex {flexa(x[3:6]):5.1f} talus lat {-x[0]:.1f} up {x[1]:.1f} ant {x[2]:.1f} | fib ER {twist(f[3:]):5.1f} lat {-m[0]:.1f} post {-m[2]:.1f} up {m[1]:.1f} | gap %.1f %.1f | "%pen(x)+str(s)
LAT={'2':60,'3':60,'4':15}   # assumed lateral push of the talus, N
SER=[('0',(),False,(0,3,6,9)),('1',('AITFL',),False,(9,10,11,12)),('2',('AITFL',),True,(12,13,14,16)),
     ('3',('AITFL','PITFL'),True,(16,18,20)),('4',('AITFL','PITFL',*DELT),True,(20,22,24,26,28))]
if __name__=='__main__':
    for n,l in L.items(): print(n,'len',l['L0'].mean().round(1),'A',l['A'].mean(0).round(1),'B',l['B'].mean(0).round(1))
    for tq in (0,7.5,20): x,s=solve(torque=tq); print('T',tq,desc(x,s))
    
    for S in ((-10,-20,-30),(10,18)):
        x=None
        for fl in S: x,s=solve(torque=0,fl=fl,x0=x); print('F',fl,desc(x,s))
    def gap(x):
        f,_=T(x[6:12],cen['fibula']);A,B=L['AITFL']['A'],L['AITFL']['B'];return np.linalg.norm(A-f(B),axis=1).mean()-L['AITFL']['L0'].mean()/1.005
    for c in ((),('AITFL',),('AITFL','IOL'),('AITFL','IOL','PITFL','IOM')): x,s=solve(cut=c,torque=5); print('cut',c,'ant diastasis %.1f'%gap(x),desc(x,s)[:110])
    print('--- SER'); x=None
    for name,c,fr,ers in SER:
        for e in ers: x,s=solve(cut=c,er=e,frac=fr,x0=x,lat=LAT.get(name,0)); print(name,desc(x,s))
