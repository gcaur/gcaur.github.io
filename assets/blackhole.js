/* FIG. 02 — a supermassive black hole you can starve.
 *
 * Light paths are integrated through the Schwarzschild metric once per size and
 * stored as a map (where each ray crosses the disc, where it escapes). Every
 * frame then only shades that map, so the lensing is exact but cheap.
 *
 * Click the hole: it blows its gas out as clumps. Click a clump: it splits, then
 * splits again, then evaporates. With no gas left the hole goes quiescent.
 * Clumps left alone fall back in. Remove the <script> tag to remove all of it.
 */
(() => {
  'use strict';

  const hero = document.querySelector('.hero');
  if (!hero) return;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return;

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const R_OUT = 9, EXTENT = 12.5, MAX_BLOBS = 20, MAX_PUFFS = 8;

  /* ------------------------------------------------------------ shaders */
  const HEAD = '#version 300 es\nprecision highp float;precision highp int;\n';
  const VERT = HEAD + 'void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}';

  const NOISE = `
  float hash(vec3 p){p=fract(p*.3183099+vec3(.71,.113,.419));p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
  float vnoise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*f*(f*(f*6.-15.)+10.);
    return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
  float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vnoise(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=.5;}return s;}
  // Planck radiance at three wavelengths, normalised to the brightest channel
  vec3 planck(float T){vec3 l=vec3(.610,.545,.460);vec3 c=1./(pow(l,vec3(5.))*(exp(14388./(l*max(T,700.)))-1.));return c/max(c.r,max(c.g,c.b));}`;

  // Photon paths: a = -(3/2) h^2 r / |r|^5, with the horizon at r = 1
  const MAP = HEAD + `
  uniform vec2 res; uniform float ext,tilt;
  layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;
  void main(){
    vec2 uv=(gl_FragCoord.xy/res*2.-1.)*ext;
    float c=cos(tilt),s=sin(tilt);
    vec3 n=vec3(0.,-c,s),up=vec3(0.,s,c);
    vec3 p=n*40.+vec3(uv.x,0.,0.)+up*uv.y, v=-n;
    vec3 L=cross(p,v); float h2=dot(L,L);
    vec2 H[3]; H[0]=H[1]=H[2]=vec2(99.); int k=0; float cap=0.;
    for(int i=0;i<420;i++){
      float r=length(p);
      if(r<1.01){cap=1.;break;}
      if(r>42.&&dot(p,v)>0.)break;
      float dt=clamp(.045*r*r/(r+1.5),.012,1.2);
      vec3 a1=-1.5*h2*p/pow(r,5.);
      vec3 vm=v+a1*dt*.5, q=p+vm*dt; float rq=length(q);
      vec3 w=vm-1.5*h2*q/pow(rq,5.)*dt*.5;
      if(p.z*q.z<0.&&k<3){H[k]=mix(p,q,p.z/(p.z-q.z)).xy;k++;}
      p=q;v=w;
    }
    o0=vec4(H[0],H[1]); o1=vec4(H[2],L.z,sqrt(h2)); o2=vec4(normalize(v),cap);
  }`;

  const HOLE = HEAD + NOISE + `
  uniform sampler2D m0,m1,m2; uniform ivec2 org; uniform float time,fuel,flare,hover;
  out vec4 o;
  const float P=26.;
  float streaks(float r,float ph,float t,float seed){
    float a=ph-t*2.1*pow(r,-1.5);
    vec3 q=vec3(cos(a)*1.9,sin(a)*1.9,r*2.3+seed);
    float n=fbm(q+vec3(0,0,fbm(q*1.7)*1.1));
    float f=vnoise(vec3(cos(a)*3.2,sin(a)*3.2,r*11.+seed));
    return n*.78+f*.22;
  }
  vec4 disc(vec2 h,float Lz,float t){
    float r=length(h);
    if(r>${R_OUT.toFixed(1)}||r<2.9)return vec4(0.);
    // starved discs empty from the inside out
    float rin=mix(8.8,3.,smoothstep(0.,.75,fuel));
    float edge=smoothstep(rin,rin+.55+1.8*(1.-fuel),r)*smoothstep(${R_OUT.toFixed(1)},5.4,r);
    if(edge<=0.)return vec4(0.);
    float ph=atan(h.y,h.x);
    // two phases cross-faded, so the shear never winds up
    float f1=fract(t/P),f2=fract(t/P+.5),w=abs(f1*2.-1.);
    float n=mix(streaks(r,ph,f1*P,floor(t/P)*7.3),streaks(r,ph,f2*P,floor(t/P+.5)*7.3+40.),w);
    n=smoothstep(.24,.78,n);
    // gravitational redshift and Doppler factor for a circular orbit
    float g=sqrt(max(1.-1.5/r,.01))/(1.+Lz*sqrt(.5/(r*r*r)));
    float T=pow(3.4/r,.75);
    float Tk=mix(2100.,3500.,fuel)*T*g*(1.+.12*flare)+650.;
    float I=pow(T,1.55)*pow(g,2.7)*(.05+1.5*n*n*n)*(.25+1.25*fuel)*(1.+1.4*flare+.18*hover);
    float a=edge*mix(.42,.96,n)*smoothstep(0.,.35,fuel+.04);
    return vec4(planck(Tk)*I*a*2.1,a);
  }
  void main(){
    ivec2 b=(ivec2(gl_FragCoord.xy)-org)*2; vec4 sum=vec4(0.);
    for(int j=0;j<4;j++){
      ivec2 q=b+ivec2(j&1,j>>1);
      vec4 A=texelFetch(m0,q,0),B=texelFetch(m1,q,0),C=texelFetch(m2,q,0);
      vec4 c=disc(A.xy,B.z,time);
      vec4 d=disc(A.zw,B.z,time); c+=d*(1.-c.a);
      if(C.w>.5) c+=vec4(0.,0.,0.,1.)*(1.-c.a);
      // photon ring: light that circled the hole, piling up at b = (3/2)sqrt(3) r_s
      float x=B.w-2.598, side=clamp(-B.z/2.6,-1.,1.);
      float ring=x>0.?exp(-x*mix(7.5,11.,fuel)):exp(x*26.);
      vec3 rc=mix(vec3(.46,.60,.86)*.20,vec3(1.,.70,.40)*1.15,smoothstep(0.,.8,fuel))*(1.+.75*side*(.35+.65*fuel));
      c.rgb+=rc*ring*(1.-c.a*(x>0.?1.:.0))*(x>-.12?1.:0.);
      sum+=c;
    }
    o=sum*.25;
  }`;

  const GAS = HEAD + NOISE + `
  uniform vec2 box; uniform float q,H,time,unit; uniform int nb,np;
  uniform vec4 blob[${MAX_BLOBS}]; uniform vec4 blobB[${MAX_BLOBS}]; uniform vec4 puff[${MAX_PUFFS}];
  out vec4 o;
  void main(){
    vec2 x=vec2(gl_FragCoord.x,H-gl_FragCoord.y)/q+box;
    vec4 c=vec4(0.);
    // surface wobble
    vec2 wob=vec2(vnoise(vec3(x/unit*.62,time*.19)),vnoise(vec3(x/unit*.62+31.,time*.19)))-.5;
    vec2 y=x+wob*unit*.40;
    // smooth union of spheres in height-field form: exact spheres when alone, liquid necks when close
    float k=unit*.16,S=0.,R=0.,heat=0.; vec2 D=vec2(0.),ctr=vec2(0.);
    for(int i=0;i<nb;i++){
      vec2 d=y-blob[i].xy; float r=blob[i].z;
      if(r<.5)continue;
      vec2 u=blobB[i].xy; float l=length(u);
      if(l>.001){vec2 e=u/l;float al=dot(d,e);d+=e*al*(1./(1.+l)-1.)+(d-e*al)*(l*.5);}
      float w=exp(clamp((r*r-dot(d,d))/r/k,-40.,40.));
      S+=w;D+=w*d;R+=w*r;heat+=w*blob[i].w;ctr+=w*blobB[i].zw;
    }
    if(S>0.){
      float Q=k*log(S); D/=S;R/=S;heat/=S;ctr/=S;
      float a=smoothstep(-.9/q,.9/q,Q*.5);
      if(a>0.){
        float h=sqrt(max(Q*R,0.));
        vec3 N=normalize(vec3(D,h+.001*R));
        // light arrives from the disc, which sits a little in front of the clumps
        vec3 Ld=normalize(vec3(-x,unit*3.2));
        float lit=pow(clamp(dot(N,Ld)*.5+.5,0.,1.),2.2);
        float fres=pow(1.-N.z,3.);
        // march through the body to give the gas real depth
        float dens=0.; vec3 em=vec3(0.); vec3 base=vec3(D/unit*.95,0.)+vec3(ctr,time*.05);
        const int M=14;
        for(int j=0;j<M;j++){
          float z=mix(h,-h,(float(j)+.5)/float(M));
          vec3 s=base+vec3(0.,0.,z/unit*.95);
          vec3 wp=vec3(vnoise(s*1.6),vnoise(s*1.6+17.),vnoise(s*1.6+41.));
          float n=fbm(s*1.5+wp*2.1);
          float fil=1.-abs(n*2.-.98); fil=pow(clamp(fil,0.,1.),7.);     // thin glowing filaments
          float rr=(dot(D,D)+z*z)/(R*R), core=exp(-rr*2.6);
          float body=smoothstep(.28,.70,n);
          float e=fil*(.35+1.1*core)+core*.42*body;
          em+=planck(1250.+1500.*heat*(core*.75+fil*.55))*e*exp(-dens)*(2.*h/unit);
          dens+=(.10+.30*body)*(2.*h/unit)*.42;
        }
        em*=2.1/float(M)*heat*mix(1.,1.45,clamp(1.-R/unit,0.,1.));
        vec3 col=em*(.7+.6*lit)+vec3(.052,.026,.018)*(.4+lit);
        col+=vec3(1.,.52,.20)*pow(lit,2.)*fres*.95;                 // disc light grazing the near limb
        col+=vec3(.16,.62,.58)*fres*pow(1.-lit,1.5)*.55;            // cool far limb, the page's teal
        vec3 V=normalize(Ld+vec3(0.,0.,1.3));
        float sp=max(dot(N,V),0.); col+=vec3(1.,.84,.66)*(pow(sp,160.)*.55+pow(sp,18.)*.045);
        c=vec4(col*a,a*.97);
      }
    }
    // evaporating gas
    for(int i=0;i<np;i++){
      vec2 d=(x-puff[i].xy)/puff[i].z; float t=puff[i].w,l=length(d);
      float rad=.75+1.75*(1.-pow(1.-t,2.6));
      if(l>rad*1.9)continue;
      // expanding shell of thin filaments: noise is sampled in the gas frame, so it stretches as it grows
      vec2 e=d/rad; vec3 s=vec3(e*1.25,float(i)*5.+puff[i].z);
      vec3 wp=vec3(vnoise(s*1.4+t*.5),vnoise(s*1.4+13.-t*.4),t*.35);
      float a=1.-abs(fbm(s*1.15+wp*1.9)*2.-.96),b=1.-abs(fbm(s*2.1+wp*2.6+9.)*2.-.96);
      float fil=pow(clamp(a,0.,1.),13.)+.55*pow(clamp(b,0.,1.),17.);
      float rl=length(e), shell=exp(-pow((rl-.62)/.34,2.))+.55*(1.-t)*exp(-rl*rl*5.);
      float fade=pow(1.-t,1.7)*smoothstep(0.,.05,t);
      vec3 g=mix(planck(2500.),vec3(.95,.42,.20),smoothstep(0.,.4,t)); g=mix(g,vec3(.22,.62,.60),smoothstep(.35,.95,t));
      float m=shell*(fil*1.25+.055)*fade;
      c.rgb+=g*(m*1.5+exp(-rl*rl*9.)*pow(1.-t,9.)*1.6);
    }
    o=c;
  }`;

  const DOWN = HEAD + `uniform sampler2D s;uniform vec2 px;uniform float first;out vec4 o;
  void main(){vec2 u=gl_FragCoord.xy*px;vec2 d=px*.5;
    vec4 c=(texture(s,u+d*vec2(-1,-1))+texture(s,u+d*vec2(1,-1))+texture(s,u+d*vec2(-1,1))+texture(s,u+d*vec2(1,1)))*.25;
    if(first>.5){float m=max(c.r,max(c.g,c.b));c.rgb*=smoothstep(.35,1.6,m);c.rgb=min(c.rgb,vec3(6.));}
    o=c;}`;
  const UP = HEAD + `uniform sampler2D s;uniform vec2 px,tx;out vec4 o;
  void main(){vec2 u=gl_FragCoord.xy*px;vec4 c=texture(s,u)*4.;
    c+=(texture(s,u+tx*vec2(1,0))+texture(s,u-tx*vec2(1,0))+texture(s,u+tx*vec2(0,1))+texture(s,u-tx*vec2(0,1)))*2.;
    c+=texture(s,u+tx)+texture(s,u-tx)+texture(s,u+tx*vec2(1,-1))+texture(s,u+tx*vec2(-1,1));o=c/16.;}`;
  const FINAL = HEAD + `uniform sampler2D s,b;uniform vec2 res;out vec4 o;
  vec3 aces(vec3 x){return clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0.,1.);}
  float dith(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))))-.5;}
  void main(){vec2 u=gl_FragCoord.xy/res;vec4 c=texture(s,u);vec3 g=texture(b,u).rgb;
    vec2 e=min(u,1.-u)*res;vec2 z=smoothstep(vec2(0.),vec2(min(res.x,res.y)*.34),e);float f=z.x*z.y;
    g*=mix(1.,.25,smoothstep(.6,1.,c.a)*(1.-smoothstep(.0,.12,max(c.r,c.g))));
    vec3 l=aces((c.rgb+g*.17*f)*.85);l=pow(l,vec3(1./2.2));
    // only the glow, never the solid parts, carries partial alpha
    float a=max(c.a,max(l.r,max(l.g,l.b)));
    l+=dith(gl_FragCoord.xy)/255.*a;
    o=vec4(max(l,0.),a);}`;

  /* ----------------------------------------------------------- GL set-up */
  function program(fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(s));
    }
    gl.linkProgram(p);
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name; u[a.replace('[0]', '')] = gl.getUniformLocation(p, a); }
    return { p, u };
  }
  function target(w, h, count, filter) {
    const f = gl.createFramebuffer(), tex = [];
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    for (let i = 0; i < count; i++) {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); tex.push(t);
    }
    gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return { f, tex, w, h };
  }
  const free = t => { if (t) { t.tex.forEach(x => gl.deleteTexture(x)); gl.deleteFramebuffer(t.f); } };
  const bindTex = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
  const tri = () => gl.drawArrays(gl.TRIANGLES, 0, 3);

  let P;
  try { P = { map: program(MAP), hole: program(HOLE), gas: program(GAS), down: program(DOWN), up: program(UP), final: program(FINAL) }; }
  catch (e) { console.warn('blackhole.js:', e.message); return; }
  gl.bindVertexArray(gl.createVertexArray());

  /* --------------------------------------------------------------- page */
  const css = document.createElement('style');
  css.textContent = `
  .bh{position:absolute;width:0;height:0;z-index:12;pointer-events:none}
  .bh.pinned{position:fixed}
  .bh canvas{position:absolute;display:block}
  .bh button{position:absolute;padding:0;border:0;background:none;border-radius:50%;cursor:pointer;pointer-events:auto;
    transform:translate(-50%,-50%);touch-action:manipulation;-webkit-tap-highlight-color:transparent}
  .bh-cap{position:absolute;transform:translateX(-50%);white-space:nowrap;text-align:center;
    font-family:'IBM Plex Mono',monospace;font-size:.66rem;letter-spacing:.05em;line-height:1.5;color:var(--muted-dim)}
  .bh:not(.pinned) .bh-cap{display:none}
  .bh-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  @media print{.bh{display:none}}`;
  document.head.append(css);

  const host = document.createElement('div'); host.className = 'bh';
  canvas.setAttribute('aria-hidden', 'true');
  const core = document.createElement('button'); core.type = 'button';
  const cap = document.createElement('div'); cap.className = 'bh-cap'; cap.setAttribute('aria-hidden', 'true');
  const live = document.createElement('div'); live.className = 'bh-sr'; live.setAttribute('role', 'status');
  host.append(canvas, cap, core, live);
  document.body.append(host);

  /* -------------------------------------------------------------- state */
  let size = 200, unit = 28, pinned = false, region = null, box = null, q = 1, qMax = 2;
  let map = null, scene = null, chain = [], bhRect = null;
  let mode = 'active';              // active | dispersed | dormant
  let blobs = [], puffs = [], fuel = 1, flare = 0, hover = 0, hovering = false, clock = 40, nextId = 0;

  const TEXT = {
    active: ['active nucleus', 'Black hole, active. Press to disperse its gas.'],
    dispersed: ['fuel dispersed', 'Gas dispersed. Press a clump to break it up, or the black hole to pull the gas back.'],
    dormant: ['quiescent', 'Black hole, dormant. Press to feed it again.']
  };
  function setMode(m, quiet) {
    mode = m; cap.innerHTML = 'FIG. 02 —<br>' + TEXT[m][0] + '.';
    core.setAttribute('aria-label', TEXT[m][1]);
    if (!quiet) live.textContent = TEXT[m][1];
  }

  function layout() {
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const margin = (vw - 1024) / 2;             // free space beside the text column
    pinned = margin >= 165 && vh >= 560;
    host.classList.toggle('pinned', pinned);
    if (pinned) {
      size = Math.min(205, margin * .65);
      host.style.left = margin / 2 + 'px'; host.style.top = vh - size * .34 - 62 + 'px';
      region = { l: 6 - margin / 2, r: Math.min(vw * .42, 560), t: -Math.min(vh - 150, 470), b: size * .34 + 50 };
    } else {
      // too narrow for a free margin: sit in the empty strip above the headline and scroll with it
      const r = hero.getBoundingClientRect(); size = vw < 480 ? 86 : 102;
      const x = Math.max(28, margin) + size * .5;      // flush with the text column
      host.style.left = x + 'px'; host.style.top = r.top + scrollY + 46 + 'px';
      region = { l: 8 - x, r: Math.min(vw - x - 6, 520), t: -40, b: Math.min(vh * .62, 440) };
    }
    unit = Math.max(23, Math.min(36, size * .15));
    core.style.width = size * .62 + 'px'; core.style.height = Math.max(44, size * .46) + 'px';
    cap.style.top = size * .34 + 'px';
    for (const b of blobs) { b.x = clampTo(b.x, region.l + b.r, region.r - b.r); b.y = clampTo(b.y, region.t + b.r, region.b - b.r); }
    resize();
  }
  const clampTo = (v, a, b) => Math.max(a, Math.min(b, v));

  // The canvas is only as large as it needs to be: small at rest, wider while gas is loose
  function resize() {
    const half = size * EXTENT / (2 * R_OUT);
    const busy = blobs.length || puffs.length;
    const l = busy ? Math.min(region.l, -half) : -half, r = busy ? Math.max(region.r, half) : half;
    const t = busy ? Math.min(region.t, -half) : -half, b = busy ? Math.max(region.b, half) : half;
    q = Math.min(devicePixelRatio || 1, qMax);
    const w = Math.round((r - l) * q), h = Math.round((b - t) * q);
    const n = Math.round(half * 2 * q);
    box = { l, t };
    bhRect = { x: Math.round((-half - l) * q), y: h - n - Math.round((-half - t) * q), n };
    if (!scene || scene.w !== w || scene.h !== h) {
      canvas.width = w; canvas.height = h;
      free(scene); chain.forEach(free); chain = [];
      scene = target(w, h, 1, gl.LINEAR);
      for (let i = 1, a = w, c = h; i <= 5 && Math.min(a, c) > 8; i++) { a = Math.ceil(a / 2); c = Math.ceil(c / 2); chain.push(target(a, c, 1, gl.LINEAR)); }
    }
    canvas.style.cssText = `left:${l}px;top:${t}px;width:${w / q}px;height:${h / q}px`;
    if (!map || map.w !== n * 2) {
      free(map); map = target(n * 2, n * 2, 3, gl.NEAREST);
      gl.viewport(0, 0, n * 2, n * 2); gl.disable(gl.BLEND); gl.useProgram(P.map.p);
      gl.uniform2f(P.map.u.res, n * 2, n * 2); gl.uniform1f(P.map.u.ext, EXTENT); gl.uniform1f(P.map.u.tilt, .1815);
      tri();
    }
  }

  /* -------------------------------------------------------- interaction */
  function addBlob(x, y, vx, vy, r, gen) {
    const el = document.createElement('button'); el.type = 'button';
    const b = { id: nextId++, x, y, vx, vy, r: 0, R: r, gen, age: 0, seed: Math.random() * 60, el, fall: false };
    el.setAttribute('aria-label', gen < 2 ? 'Gas clump. Press to split it.' : 'Small gas clump. Press to evaporate it.');
    const d = Math.max(44, r * 2.1); el.style.width = el.style.height = d + 'px';
    el.addEventListener('click', () => hit(b)); host.append(el); blobs.push(b); return b;
  }
  function drop(b) { b.el.remove(); blobs.splice(blobs.indexOf(b), 1); }

  function disperse() {
    const base = pinned ? -2.62 : 2.55, spread = pinned ? 1.65 : 1.5;   // fan out into the open side
    flare = 1;
    for (let i = 0; i < 4; i++) {
      const a = base + (i / 3 - .28) * spread + (Math.random() - .5) * .14, s = 330 + 150 * ((i * 2) % 3) / 2 + Math.random() * 50;
      const c = -Math.cos(a), d = Math.sin(a);
      addBlob(c * size * .3, d * size * .12, c * s - d * 60, d * s + c * 60, unit * (1.04 - .06 * (i % 3)), 0);
    }
    setMode('dispersed'); resize();
  }
  function hit(b) {
    if (b.fall || !blobs.includes(b)) return;
    const focused = document.activeElement === b.el;
    let next = null;
    if (b.gen < 2) {
      const a = Math.random() * Math.PI, r = b.R * .69, s = 95;
      for (const k of [1, -1]) {
        const n = addBlob(b.x + Math.cos(a) * k * r * .35, b.y + Math.sin(a) * k * r * .35,
          b.vx * .4 + Math.cos(a) * k * s, b.vy * .4 + Math.sin(a) * k * s, r, b.gen + 1);
        n.r = r * .92; n.seed = b.seed + k * .15; n.age = 1; next = next || n;
      }
    } else {
      if (puffs.length >= MAX_PUFFS) puffs.shift();
      puffs.push({ x: b.x, y: b.y, r: b.R * 1.25, t: 0 });
    }
    drop(b);
    for (const o of blobs) o.age = Math.min(o.age, 6);      // playing keeps the gas from falling back
    if (!blobs.length) setMode('dormant');
    if (focused) ((next || blobs[0] || {}).el || core).focus({ preventScroll: true });
    if (reduce.matches) settle();
    wake();
  }
  core.addEventListener('click', () => {
    if (mode === 'active') { if (fuel > .8) disperse(); }
    else if (mode === 'dispersed') blobs.forEach(b => { b.fall = true; });
    else { setMode('active'); flare = .35; }
    if (reduce.matches) settle();
    wake();
  });
  core.addEventListener('pointerenter', () => { hovering = true; wake(); });
  core.addEventListener('pointerleave', () => { hovering = false; wake(); });

  /* --------------------------------------------------------- simulation */
  function step(dt) {
    clock += reduce.matches ? 0 : dt;
    let mass = 0;
    for (const b of [...blobs]) {
      b.age += dt; mass += [4, 2, 1][b.gen];
      if (b.age > 32) b.fall = true;
      const d = Math.hypot(b.x, b.y) || 1;
      if (b.fall) {
        // spiral inward, stretching as it goes
        const a = 26000 / (d + 40) + 90;
        b.vx += (-b.x / d * a - b.y / d * a * .35) * dt; b.vy += (-b.y / d * a + b.x / d * a * .35) * dt;
        b.fell = (b.fell || 0) + dt;                    // orbits decay, so nothing circles for long
        const damp = Math.exp(-(.9 + b.fell * .5) * dt); b.vx *= damp; b.vy *= damp;
        if (d < size * (.2 + .05 * b.fell)) { flare = Math.min(1, flare + .12); drop(b); continue; }
        b.r += (b.R * clampTo((d - size * .16) / (size * .5), .12, 1) - b.r) * Math.min(1, dt * 9);
      } else {
        const damp = Math.exp(-1.9 * dt); b.vx *= damp; b.vy *= damp;
        // slow drift, soft walls, clear of the hole and of one another
        const t = clock * .16 + b.seed;
        b.vx += Math.sin(t * 1.3 + b.seed) * 17 * dt; b.vy += Math.cos(t * 1.7 + b.seed * 2.) * 17 * dt;
        const m = b.R + 10, wall = 7;
        b.vx += (Math.max(0, region.l + m - b.x) - Math.max(0, b.x - region.r + m)) * wall * dt;
        b.vy += (Math.max(0, region.t + m - b.y) - Math.max(0, b.y - region.b + m)) * wall * dt;
        const ex = b.x / 1.5, ed = Math.hypot(ex, b.y) || 1, keep = size * .40 + b.R;
        if (ed < keep && b.age > .25) { b.vx += ex / ed * (keep - ed) * 8 * dt; b.vy += b.y / ed * (keep - ed) * 8 * dt; }
        for (const o of blobs) if (o !== b) {
          const x = b.x - o.x, y = b.y - o.y, l = Math.hypot(x, y) || 1, gap = (b.R + o.R) * 1.28 - l;
          if (gap > 0) { b.vx += x / l * gap * 9 * dt; b.vy += y / l * gap * 9 * dt; }
        }
        b.r += (b.R - b.r) * Math.min(1, dt * 4.5);
      }
      b.x += b.vx * dt; b.y += b.vy * dt;
    }
    if (mode === 'dispersed' && !blobs.length) setMode('active');   // it all fell back in
    for (const p of [...puffs]) { p.t += dt / 1.9; if (p.t >= 1) puffs.splice(puffs.indexOf(p), 1); }
    const goal = mode === 'active' ? 1 : mode === 'dormant' ? 0 : .22 + .34 * Math.min(1, mass / 16);
    fuel += (goal - fuel) * (1 - Math.exp(-dt * (mode === 'dormant' ? .75 : 1.1)));
    if (Math.abs(goal - fuel) < .002) fuel = goal;
    flare *= Math.exp(-dt * 1.7); if (flare < .002) flare = 0;
    const hv = hovering && mode !== 'dispersed' ? 1 : 0; hover += (hv - hover) * (1 - Math.exp(-dt * 7)); if (Math.abs(hv - hover) < .01) hover = hv;
  }
  function settle() { for (let i = 0; i < 180; i++) step(1 / 30); for (const b of blobs) { b.vx = b.vy = 0; b.age = 2; } }

  /* ---------------------------------------------------------- rendering */
  const A = new Float32Array(MAX_BLOBS * 4), B = new Float32Array(MAX_BLOBS * 4), F = new Float32Array(MAX_PUFFS * 4);
  function render() {
    const { w, h } = scene; let g;
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.f); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND); g = P.hole; gl.useProgram(g.p);
    gl.viewport(bhRect.x, bhRect.y, bhRect.n, bhRect.n);
    for (let i = 0; i < 3; i++) { bindTex(i, map.tex[i]); gl.uniform1i(g.u['m' + i], i); }
    gl.uniform2i(g.u.org, bhRect.x, bhRect.y); gl.uniform1f(g.u.time, clock); gl.uniform1f(g.u.fuel, fuel);
    gl.uniform1f(g.u.flare, flare); gl.uniform1f(g.u.hover, hover); tri();

    if (blobs.length || puffs.length) {
      blobs.forEach((b, i) => {
        const s = b.fall ? Math.min(1.6, Math.hypot(b.vx, b.vy) / 260) : Math.min(.35, Math.hypot(b.vx, b.vy) / 900), v = Math.hypot(b.vx, b.vy) || 1;
        A.set([b.x, b.y, b.r, 1 - .13 * b.gen], i * 4); B.set([b.vx / v * s, b.vy / v * s, b.seed, b.seed * .37], i * 4);
      });
      puffs.forEach((p, i) => F.set([p.x, p.y, p.r, p.t], i * 4));
      g = P.gas; gl.useProgram(g.p); gl.viewport(0, 0, w, h);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(g.u.box, box.l, box.t); gl.uniform1f(g.u.q, q); gl.uniform1f(g.u.H, h); gl.uniform1f(g.u.time, clock); gl.uniform1f(g.u.unit, unit);
      gl.uniform1i(g.u.nb, blobs.length); gl.uniform1i(g.u.np, puffs.length);
      gl.uniform4fv(g.u.blob, A); gl.uniform4fv(g.u.blobB, B); gl.uniform4fv(g.u.puff, F); tri();
      gl.disable(gl.BLEND);
    }
    // bloom
    let src = scene; g = P.down; gl.useProgram(g.p); gl.uniform1i(g.u.s, 0);
    chain.forEach((t, i) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.f); gl.viewport(0, 0, t.w, t.h); bindTex(0, src.tex[0]);
      gl.uniform2f(g.u.px, 1 / t.w, 1 / t.h); gl.uniform1f(g.u.first, i ? 0 : 1); tri(); src = t;
    });
    g = P.up; gl.useProgram(g.p); gl.uniform1i(g.u.s, 0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = chain.length - 1; i > 0; i--) {
      const s = chain[i], t = chain[i - 1]; gl.bindFramebuffer(gl.FRAMEBUFFER, t.f); gl.viewport(0, 0, t.w, t.h); bindTex(0, s.tex[0]);
      gl.uniform2f(g.u.px, 1 / t.w, 1 / t.h); gl.uniform2f(g.u.tx, 1 / s.w, 1 / s.h); tri();
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); g = P.final; gl.useProgram(g.p);
    bindTex(0, scene.tex[0]); bindTex(1, chain[0].tex[0]); gl.uniform1i(g.u.s, 0); gl.uniform1i(g.u.b, 1); gl.uniform2f(g.u.res, w, h); tri();
    host.style.transform = `translate(${(Math.sin(clock * .31) * 3.5).toFixed(2)}px,${(Math.sin(clock * .47) * 5).toFixed(2)}px)`;   // slow drift
    for (const b of blobs) { b.el.style.left = b.x + 'px'; b.el.style.top = b.y + 'px'; }
  }

  /* --------------------------------------------------------------- loop */
  let raf = 0, last = 0, slow = 0, seen = true, dead = false, wasBusy = false;
  function frame(now) {
    raf = 0; if (dead) return;
    const raw = (now - last) / 1000; last = now;
    // drop resolution on machines that cannot keep up (a steady 30 fps is usually a battery-saver cap, not strain)
    if (raw < .25) { slow = slow * .95 + raw * .05; if (slow > .046 && qMax > 1) { qMax = Math.max(1, Math.min(q, qMax) - .35); slow = 0; resize(); } }
    step(Math.min(raw, .04));
    const busy = blobs.length + puffs.length > 0;
    if (busy !== wasBusy) { wasBusy = busy; resize(); }
    render();
    const moving = !reduce.matches || puffs.length || flare || (fuel > 0 && fuel < 1 && mode !== 'dispersed') || (hover > 0 && hover < 1);
    if (moving) wake();
  }
  function wake() { if (!raf && seen && !document.hidden && !dead) { if (performance.now() - last > 300) last = performance.now() - 16; raf = requestAnimationFrame(frame); } }

  new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; wake(); }, { rootMargin: '80px' }).observe(canvas);
  document.addEventListener('visibilitychange', wake);
  reduce.addEventListener('change', wake);
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { layout(); wake(); }, 120); });
  canvas.addEventListener('webglcontextlost', () => { dead = true; host.remove(); });
  if (document.fonts) document.fonts.ready.then(() => { if (!pinned) { layout(); wake(); } });

  setMode('active', true); layout(); wake();
})();
