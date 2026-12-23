// Fragment shaders for the window backgrounds. Rendered once, offline, to 4K pictures (tools/render.cjs).
const common = `#version 300 es
precision highp float;
out vec4 o; uniform vec2 R;
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float h2(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n1(float x){float i=floor(x),f=fract(x);f=f*f*f*(f*(f*6.-15.)+10.);return mix(h1(i),h1(i+1.),f);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
 return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;mat2 m=mat2(.8,.6,-.6,.8);for(int i=0;i<7;i++){s+=a*n2(p);p=m*p*2.03+17.;a*=.5;}return s;}
float ridge(float x){float a=.5,s=0.;for(int i=0;i<8;i++){float v=1.-abs(n1(x)*2.-1.);s+=a*v*v;x=x*2.07+31.7;a*=.47;}return s;}
vec3 grain(vec3 c){float g=h2(gl_FragCoord.xy+.37)+h2(gl_FragCoord.yx*1.31+9.1)-1.;return c+g*.0105;}
`
const mountains = common + `
// A stand of conifers along a ridge: narrow spires of uneven height, thinner towards the tip.
float trees(float x,float y,float base,float size,float seed){
 float hit=0.;
 for(int k=0;k<3;k++){float sc=size*(1.-.22*float(k));float cx=x/sc*2.6+float(k)*.37+seed;float id=floor(cx);
  for(int j=-1;j<=1;j++){float c=id+float(j);float r=h1(c+seed*7.+float(k)*13.);if(r<.12)continue;
   float px=(cx-(c+.5+(h1(c*1.7+seed)-.5)*.7));float stand=n1(c*.11+seed*3.);if(h1(c*2.3+seed)>.35+stand*1.1)continue;float ht=sc*(.30+.70*r)*(.45+1.15*stand);float t=clamp((y-base)/ht,0.,1.);
   if(y>base+ht)continue;
   float w=(.46*(1.-t))*(.72+.28*abs(sin(t*26.+c)))*(.7+.5*r);
   hit=max(hit,smoothstep(w+.03,w-.03,abs(px)));}}
 return hit;}
void main(){vec2 uv=gl_FragCoord.xy/R.y;float X=uv.x,Y=uv.y;
 vec3 top=vec3(.835,.882,.898),low=vec3(.945,.946,.925);
 vec3 c=mix(low,top,smoothstep(.55,1.05,Y));
 float d=distance(uv,vec2(1.24,.80));c+=vec3(.075,.062,.030)*exp(-d*d*7.);
 c=mix(c,vec3(.965,.968,.96),.55*smoothstep(.42,.78,fbm(vec2(X*1.5,Y*4.6)+3.)));
 vec3 mist=vec3(.922,.936,.932);
 const int N=9;
 for(int i=0;i<N;i++){float f=float(i)/float(N-1);
  float base=mix(.70,-.02,pow(f,.92));float amp=mix(.15,.27,f)*(1.-.35*f);
  float x=X*mix(1.5,1.05,f)+float(i)*7.31;
  float hgt=base+amp*(ridge(x)-.30)+.05*(n1(X*1.2+float(i)*3.)-.5);
  vec3 far=vec3(.795,.852,.872),mid=vec3(.600,.704,.722),near=vec3(.405,.520,.500);
  vec3 body=f<.5?mix(far,mid,f*2.):mix(mid,near,(f-.5)*2.);
  body=mix(body,body*vec3(.99,1.03,.93),smoothstep(.35,.9,f)*.8);
  float slope=fbm(vec2(X*mix(9.,20.,f)+float(i)*5.,Y*mix(16.,30.,f)));
  float shade=(slope-.5)*mix(.05,.15,f);
  float m=smoothstep(hgt+.0006,hgt-.0006,Y);
  if(f>.45){float s=mix(.010,.046,(f-.45)/.55);m=max(m,trees(X,Y,hgt-.003,s,float(i)*3.7)*step(hgt-.01,Y));}
  float down=max(hgt-Y,0.);
  float fog=1.-exp(-down*mix(11.,5.,f));
  float wisp=fbm(vec2(X*2.4+float(i)*2.,Y*7.5-float(i)*1.7));
  float k=clamp(fog*mix(.98,.70,f)*(.45+1.05*wisp),0.,1.);
  vec3 lc=mix(body+shade,mist,k);
  lc+=vec3(.035,.028,.012)*exp(-abs(X-1.24)*2.2)*(1.-f);
  c=mix(c,lc,m);
  float veil=smoothstep(.50,.86,fbm(vec2(X*1.7-float(i)*4.,Y*8.+float(i)*2.3)))*smoothstep(.17,0.,abs(Y-hgt+.055));
  c=mix(c,mist,veil*mix(.62,.38,f));}
 o=vec4(grain(c),1);}`
const lake = common + `
float hill(float x,int i){float f=float(i);return .60-.020*f+(.120-.018*f)*(ridge(x*(1.1+.25*f)+f*9.1+2.)-.22);}
vec3 land(vec2 p){vec3 top=vec3(.815,.868,.890),low=vec3(.955,.942,.910);
 vec3 c=mix(low,top,smoothstep(.56,1.,p.y));float d=distance(p,vec2(.62,.66));c+=vec3(.07,.045,.012)*exp(-d*d*9.);
 c=mix(c,vec3(.97,.965,.95),.6*smoothstep(.45,.8,fbm(vec2(p.x*1.1,p.y*6.)+11.)));
 for(int i=0;i<5;i++){float f=float(i)/4.;float h=hill(p.x,i)-.035*f;
  float edge=mix(0.,.006,f)*n1(p.x*mix(60.,240.,f));
  float m=smoothstep(h+edge+.0007,h+edge-.0007,p.y);
  vec3 b=mix(vec3(.795,.848,.866),vec3(.475,.590,.585),f);
  b+=(fbm(p*vec2(18.,34.)+f*8.)-.5)*.09*f;
  float k=exp(-max(p.y-.50,0.)*mix(20.,34.,f));
  c=mix(c,mix(b,vec3(.935,.938,.922),k*.92),m);}
 return c;}
void main(){vec2 uv=gl_FragCoord.xy/R.y;float H=.50;vec3 c;
 if(uv.y>H)c=land(uv);
 else{float z=1./(H-uv.y+.018);vec2 q=vec2((uv.x-.9)*z*1.5,z*2.6);
  float near=clamp((H-uv.y)*2.,0.,1.);
  float w=fbm(q*vec2(1.,2.1))-.5;float w2=fbm(q*vec2(2.6,6.4)+7.)-.5;float w3=fbm(q*vec2(6.,15.)+3.)-.5;
  float r=(w*.050+w2*.034+w3*.018)*(.18+1.5*near);
  vec2 p=vec2(uv.x+r*.9,H+(H-uv.y)*.86+r*2.1);
  c=land(p);c=mix(c,vec3(.735,.815,.828),.20+.34*near);
  float gl=smoothstep(.045,.20,w2*.9+w3*.7);c=mix(c,vec3(.965,.960,.940),gl*(.16+.34*near));
  float dk=smoothstep(.05,.22,-(w*.7+w3*.7));c=mix(c,vec3(.520,.645,.655),dk*(.08+.34*near));}
 float fogl=exp(-pow((uv.y-H-.004)*26.,2.));c=mix(c,vec3(.945,.946,.930),fogl*(.55+.45*fbm(uv*vec2(3.,20.))));
 o=vec4(grain(c),1);}`
// Sunlight through leaves on a plaster wall: soft where the leaf is far from the wall, crisp where it is near.
const leaves = common + `
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float leaf(vec2 p,float L,float W,float b){float t=p.x/L;float w=W*pow(clamp(sin(3.14159*clamp(pow(clamp(t,0.,1.),.78),0.,1.)),0.,1.),.92);
 float bend=.10*L*t*t;float d=abs(p.y-bend)-w;float e=max(d,max(-p.x,p.x-L));return smoothstep(b,-b,e);}
float branch(vec2 uv,vec2 at,float ang,float len,float size,float b,float seed){vec2 p=rot(ang)*(uv-at);p.y-=.16*p.x*p.x/len*(h1(seed)-.2);
 float s=smoothstep(b,-b,max(abs(p.y)-size*.028*(1.3-p.x/len),max(-p.x,p.x-len)))*.9;
 for(int i=0;i<15;i++){float f=(float(i)+.6)/15.;float x=f*len;float r=h1(seed+float(i)*3.1);
  float side=mod(float(i),2.)<.5?1.:-1.;float a=side*(.62+.42*r)*(1.-.35*f);
  vec2 q=rot(a)*(p-vec2(x,0));float L=size*(1.12-.55*f)*(.75+.45*r);
  s=max(s,leaf(q,L,L*.17*(.8+.4*h1(seed+float(i))),b));}
 return s;}
// Light from a tall window falls across the wall at an angle: panes, then what the branches leave of it.
float pane(vec2 g,float x0,float x1,float y0,float y1,float b){return smoothstep(x0-b,x0+b,g.x)*smoothstep(x1+b,x1-b,g.x)*smoothstep(y0-b,y0+b,g.y)*smoothstep(y1+b,y1-b,g.y);}
void main(){vec2 uv=gl_FragCoord.xy/R.y;
 vec3 wall=vec3(.905,.918,.910)+(fbm(uv*2.2)-.5)*.030+(fbm(uv*vec2(60.,52.))-.5)*.022+(fbm(uv*240.)-.5)*.022;
 vec2 g=vec2(uv.x+uv.y*.46,uv.y+uv.x*.16);
 float w=0.;for(int i=0;i<4;i++)for(int j=0;j<3;j++){float x=.22+float(i)*.485,y=.02+float(j)*.415;
  float b=.007+.012*uv.y;w=max(w,pane(g,x,x+.45,y,y+.385,b));}
 float s=0.;
 for(int i=0;i<4;i++){float f=float(i);s=1.-(1.-s)*(1.-.45*branch(uv,vec2(-.15+f*.62,1.16+.05*h1(f)),-.75-.5*h1(f+3.),1.25,.30,.034,31.+f*5.));}
 for(int i=0;i<4;i++){float f=float(i);s=1.-(1.-s)*(1.-.55*branch(uv,vec2(-.08+f*.55,1.08),-.95+.5*h1(f+8.),1.05,.205,.013,51.+f*7.));}
 for(int i=0;i<3;i++){float f=float(i);s=1.-(1.-s)*(1.-.60*branch(uv,vec2(1.78-f*.30,1.04-.32*f),-2.50+.35*h1(f+4.),1.00,.150,.0052,71.+f*9.));}
 float light=w*(1.-s*.92);
 vec3 shade=vec3(.795,.858,.868),lit=vec3(1.050,1.030,.985);
 vec3 c=wall*mix(shade,lit,light);
 c+=vec3(.020,.012,.0)*smoothstep(.2,.6,light)*smoothstep(.95,.6,light);
 c*=.985+.03*smoothstep(1.7,.2,uv.x);
 o=vec4(grain(c),1);}`
window.SCENES = { mountains, lake, leaves }
