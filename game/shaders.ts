const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler2DShadow;
`;

export const src = (body: string, defines: string[] = []) =>
  HEAD + defines.map((d) => `#define ${d}\n`).join("") + body;

export const SCENE_VS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec2 aUv;
layout(location=3) in vec3 aCol;
uniform mat4 uViewProj, uModel;
out vec3 vPos, vNor, vCol;
out vec2 vUv;
void main(){
  vec4 w = uModel * vec4(aPos,1.0);
  vPos = w.xyz;
  vNor = mat3(uModel) * aNor;
  vUv = aUv;
  vCol = aCol;
  gl_Position = uViewProj * w;
}`;

/** Forward PBR: GGX + IBL (HDRI) + clearcoat + normal/roughness maps + wetness. Writes a tiny G-buffer. */
export const SCENE_FS = `
in vec3 vPos, vNor, vCol;
in vec2 vUv;
layout(location=0) out vec4 oColor;
layout(location=1) out vec4 oNormal;
uniform sampler2D uAlbedo, uNormalMap, uRoughMap, uEmissiveMap, uEnv;
uniform sampler2DShadow uShadow;
uniform mat4 uShadowMat;
uniform vec3 uCam, uSunDir, uSunColor, uSH[9];
uniform vec3 uColor, uEmissive;
uniform float uMetal, uRough, uCoat, uNormalStrength, uTime, uWet, uFlag;
uniform vec2 uDetail;
uniform int uMode;
uniform vec4 uLightPos[8];
uniform vec3 uLightCol[8];
uniform vec3 uHeadPos, uHeadDir;
uniform float uHeadOn;

const float PI = 3.14159265;

vec2 octEncode(vec3 n){
  n /= abs(n.x)+abs(n.y)+abs(n.z);
  vec2 e = n.z >= 0.0 ? n.xy : (1.0-abs(n.yx))*vec2(n.x>=0.0?1.0:-1.0, n.y>=0.0?1.0:-1.0);
  return e*0.5+0.5;
}
vec3 envSample(vec3 d, float rough){
  vec2 uv = vec2(atan(d.z,d.x)/(2.0*PI)+0.5, acos(clamp(d.y,-1.0,1.0))/PI);
#ifdef HDRI
  return textureLod(uEnv, uv, rough*4.0).rgb;
#else
  return uSH[0]*(d.y*0.4+0.8);
#endif
}
vec3 irradiance(vec3 n){
  return max(uSH[0] + uSH[1]*n.y + uSH[2]*n.z + uSH[3]*n.x + uSH[4]*n.x*n.y + uSH[5]*n.y*n.z
    + uSH[6]*(3.0*n.z*n.z-1.0) + uSH[7]*n.x*n.z + uSH[8]*(n.x*n.x-n.y*n.y), 0.0);
}
mat3 cotangent(vec3 N, vec3 p, vec2 uv){
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 d1 = dFdx(uv), d2 = dFdy(uv);
  vec3 dp2perp = cross(dp2,N), dp1perp = cross(N,dp1);
  vec3 T = dp2perp*d1.x + dp1perp*d2.x;
  vec3 B = dp2perp*d1.y + dp1perp*d2.y;
  float inv = inversesqrt(max(max(dot(T,T), dot(B,B)), 1e-12));
  return mat3(T*inv, B*inv, N);
}
vec3 brdf(vec3 N, vec3 V, vec3 L, vec3 diff, vec3 F0, float r){
  vec3 H = normalize(V+L);
  float NL = max(dot(N,L),0.0), NV = max(dot(N,V),1e-4), NH = max(dot(N,H),0.0), VH = max(dot(V,H),0.0);
  float a = max(r*r, 0.02), a2 = a*a;
  float d = NH*NH*(a2-1.0)+1.0;
  float D = a2/(PI*d*d);
  float k = a*0.5;
  float G = 0.25/((NL*(1.0-k)+k)*(NV*(1.0-k)+k));
  vec3 F = F0 + (1.0-F0)*pow(1.0-VH,5.0);
  return (diff/PI*(1.0-F) + min(D*G*F, vec3(30.0))) * NL;
}
vec2 envBRDF(float r, float NV){
  vec4 c0 = vec4(-1.0,-0.0275,-0.572,0.022), c1 = vec4(1.0,0.0425,1.04,-0.04);
  vec4 q = r*c0+c1;
  float a = min(q.x*q.x, exp2(-9.28*NV))*q.x+q.y;
  return vec2(-1.04,1.04)*a+q.zw;
}
float shadow(vec3 p){
#ifdef SHADOWS
  vec4 s = uShadowMat*vec4(p,1.0);
  vec3 c = s.xyz*0.5+0.5;
  if(any(lessThan(c, vec3(0.0))) || any(greaterThan(c, vec3(1.0)))) return 1.0;
  float t = 1.0/1024.0;
  c.z -= 0.0015;
  return 0.25*(texture(uShadow, c+vec3(t,t*0.5,0))+texture(uShadow, c+vec3(-t*0.5,t,0))
    +texture(uShadow, c+vec3(-t,-t*0.5,0))+texture(uShadow, c+vec3(t*0.5,-t,0)));
#else
  return 1.0;
#endif
}
void main(){
  vec4 tex = texture(uAlbedo, vUv);
  vec3 albedo = tex.rgb * uColor * vCol;
  float rough = uRough, metal = uMetal, coat = uCoat;
  vec3 Ng = normalize(vNor);
  if(!gl_FrontFacing) Ng = -Ng;
  vec3 N = Ng;
  vec2 duv = vUv*uDetail;
  float refl = clamp(metal*(1.0-rough) + coat*0.45, 0.0, 1.0);
  if(uMode == 2){ // water
    vec2 p = vPos.xz*0.05;
    vec3 a = texture(uNormalMap, p+uTime*vec2(0.021,0.013)).xyz*2.0-1.0;
    vec3 b = texture(uNormalMap, p*2.7-uTime*vec2(0.017,0.029)).xyz*2.0-1.0;
    N = normalize(vec3((a.x+b.x)*0.35, 1.0, (a.y+b.y)*0.35));
    rough = 0.04; refl = 1.0;
  } else {
#ifdef NORMALMAP
    if(uNormalStrength > 0.0){
      vec3 m = texture(uNormalMap, duv).xyz*2.0-1.0;
      m.xy *= uNormalStrength;
      N = normalize(cotangent(Ng, vPos, duv) * m);
    }
#endif
    rough *= texture(uRoughMap, duv).r;
  }
  if(uWet > 0.0 && uMode != 2){
    float up = smoothstep(0.55, 0.95, Ng.y);
    if(uMode == 1){
      float n = texture(uRoughMap, vPos.xz*0.011).g;
      float puddle = smoothstep(0.48, 0.62, n) * uWet * up;
      rough = mix(rough*(1.0-0.55*uWet), 0.04, puddle);
      albedo *= 1.0 - 0.5*uWet;
      vec2 rip = (texture(uNormalMap, vPos.xz*0.35 + uTime*vec2(0.3,0.7)).xy - 0.5)*0.045*uWet;
      N = normalize(mix(N, Ng + vec3(rip.x,0.0,rip.y), puddle));
      refl = max(refl, uWet*(0.35+0.65*puddle)*up);
    } else {
      rough *= 1.0 - 0.35*uWet;
      albedo *= 1.0 - 0.2*uWet;
    }
  }
  rough = clamp(rough, 0.03, 1.0);
  vec3 V = normalize(uCam - vPos);
  float NV = max(dot(N,V), 1e-3);
  vec3 F0 = mix(vec3(0.04), albedo, metal);
  vec3 diff = albedo*(1.0-metal);
  float sh = shadow(vPos + Ng*0.08);
  vec3 col = brdf(N,V,uSunDir,diff,F0,rough) * uSunColor * sh;
  vec3 R = reflect(-V,N);
  vec2 ab = envBRDF(rough, NV);
  col += irradiance(N)*diff;
  col += envSample(R, rough) * (F0*ab.x+ab.y) * mix(1.0, 0.65+0.35*sh, 0.8);
  for(int i=0;i<LIGHTS;i++){
    vec3 d = uLightPos[i].xyz - vPos;
    float dist2 = dot(d,d), r = uLightPos[i].w;
    if(dist2 > r*r) continue;
    float f = 1.0 - dist2/(r*r);
    col += brdf(N,V,d*inversesqrt(dist2),diff,F0,rough) * uLightCol[i] * (f*f/(1.0+dist2*0.04));
  }
  if(uHeadOn > 0.0){
    vec3 d = uHeadPos - vPos;
    float dist = length(d);
    if(dist < 60.0){
      vec3 L = d/dist;
      float cone = smoothstep(0.8, 0.96, dot(-L, uHeadDir));
      float f = 1.0 - dist/60.0;
      col += brdf(N,V,L,diff,F0,rough) * vec3(1.0,0.93,0.8) * (cone*f*f*uHeadOn*14.0/(1.0+dist*0.08));
    }
  }
  if(coat > 0.0){
    float NVc = max(dot(Ng,V), 1e-3);
    float Fc = (0.04 + 0.96*pow(1.0-NVc,5.0))*coat;
    col *= 1.0-Fc;
    col += envSample(reflect(-V,Ng), 0.02) * Fc * (0.6+0.4*sh);
    col += brdf(Ng,V,uSunDir,vec3(0.0),vec3(0.04),0.08)*uSunColor*sh*coat;
  }
  col += uEmissive * texture(uEmissiveMap, vUv).rgb * vCol;
  oColor = vec4(col, 1.0);
  oNormal = vec4(octEncode(N), rough, refl*0.49 + uFlag*0.5);
}`;

export const DEPTH_VS = `
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj, uModel;
void main(){ gl_Position = uViewProj*uModel*vec4(aPos,1.0); }`;
export const DEPTH_FS = `void main(){}`;

export const QUAD_VS = `
out vec2 vUv;
void main(){
  vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2);
  vUv = p;
  gl_Position = vec4(p*2.0-1.0, 0.99999, 1.0);
}`;

export const SKY_FS = `
in vec2 vUv;
layout(location=0) out vec4 oColor;
layout(location=1) out vec4 oNormal;
uniform mat4 uInvViewProj;
uniform vec3 uCam, uSunDir, uSunColor, uZenith, uHorizon, uGround, uCloudCol;
uniform float uStars, uClouds, uTime;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y);
}
void main(){
  vec4 w = uInvViewProj*vec4(vUv*2.0-1.0, 1.0, 1.0);
  vec3 d = normalize(w.xyz/w.w - uCam);
  float h = max(d.y,0.0);
  vec3 col = mix(uHorizon, uZenith, pow(h,0.55));
  if(d.y<0.0) col = mix(uHorizon, uGround, min(-d.y*5.0,1.0));
  float s = max(dot(d,uSunDir),0.0);
  col += uSunColor*(pow(s,1500.0)*6.0 + pow(s,24.0)*0.12);
  if(d.y>0.01){
    if(uStars>0.0){
      vec2 g = vec2(atan(d.z,d.x)*180.0, d.y*260.0);
      col += vec3(step(0.996, hash(floor(g)))) * uStars * smoothstep(0.05,0.3,d.y) * hash(floor(g)+3.0);
    }
    vec2 p = d.xz/(d.y+0.15)*1.6 + uTime*0.008;
    float n = noise(p)*0.55 + noise(p*2.3)*0.28 + noise(p*5.1)*0.17;
    float c = smoothstep(1.0-uClouds, 1.25-uClouds*0.7, n) * smoothstep(0.01,0.18,d.y);
    col = mix(col, uCloudCol + uSunColor*pow(s,6.0)*0.2, c);
  }
  oColor = vec4(col,1.0);
  oNormal = vec4(0.5,0.5,1.0,0.0);
}`;

const COMMON = `
in vec2 vUv;
uniform sampler2D uDepth, uNormal;
uniform mat4 uProj, uInvProj, uInvView;
float depthAt(vec2 uv){ return textureLod(uDepth, uv, 0.0).r; }
vec3 viewPos(vec2 uv, float d){
  vec4 p = uInvProj*vec4(uv*2.0-1.0, d*2.0-1.0, 1.0);
  return p.xyz/p.w;
}
vec3 octDecode(vec2 e){
  e = e*2.0-1.0;
  vec3 n = vec3(e, 1.0-abs(e.x)-abs(e.y));
  float t = max(-n.z,0.0);
  n.x += n.x>=0.0?-t:t; n.y += n.y>=0.0?-t:t;
  return normalize(n);
}
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(0.06711056,0.00583715)))); }
`;

/** Half resolution: screen space reflections, ambient occlusion, ray-marched volumetric fog. */
export const EFFECTS_FS = COMMON + `
layout(location=0) out vec4 oSSR;
layout(location=1) out vec4 oFog;
layout(location=2) out vec4 oAO;
uniform sampler2D uColorTex;
uniform sampler2D uNoise;
uniform sampler2DShadow uShadow;
uniform mat4 uShadowMat, uView;
uniform vec3 uCam, uSunDir, uSunColor, uFogColor;
uniform float uFogDensity, uFogHeight, uTime;
uniform vec4 uLightPos[8];
uniform vec3 uLightCol[8];
void main(){
  float d = depthAt(vUv);
  vec3 P = viewPos(vUv, d);
  float jitter = ign(gl_FragCoord.xy);
  vec4 nb = textureLod(uNormal, vUv, 0.0);
  vec3 N = normalize(mat3(uView)*octDecode(nb.xy));
  oSSR = vec4(0.0); oAO = vec4(1.0); oFog = vec4(0,0,0,1);
  bool sky = d >= 0.9999;

#ifdef SSAO
  if(!sky){
    float radius = 0.9, occ = 0.0;
    float sr = clamp(radius*uProj[1][1]/(-P.z)*0.5, 0.004, 0.09);
    float aspect = uProj[1][1]/uProj[0][0];
    for(int i=0;i<AO_N;i++){
      float a = (float(i)+jitter)*2.39996;
      float r = sr*(float(i)+0.5)/float(AO_N);
      vec2 uv = vUv + vec2(cos(a)/aspect, sin(a))*r;
      vec3 S = viewPos(uv, depthAt(uv));
      vec3 v = S-P;
      float len = length(v);
      occ += max(dot(N,v/(len+1e-4))-0.12, 0.0) * (1.0-smoothstep(radius*0.6, radius*2.0, len));
    }
    oAO = vec4(clamp(1.0-occ/float(AO_N)*2.4, 0.15, 1.0));
  }
#endif

#ifdef SSR
  float refl = fract(nb.a*2.0)/0.98;
  if(!sky && refl > 0.08 && nb.b < 0.5){
    vec3 V = normalize(P);
    vec3 R = normalize(reflect(V,N));
    float stepLen = 0.25 + (-P.z)*0.02;
    vec3 Q = P + N*0.06 + R*stepLen*jitter;
    for(int i=0;i<SSR_N;i++){
      vec3 prev = Q;
      Q += R*stepLen;
      stepLen *= 1.18;
      vec4 c = uProj*vec4(Q,1.0);
      if(c.w<=0.0) break;
      vec2 uv = c.xy/c.w*0.5+0.5;
      if(uv.x<0.0||uv.x>1.0||uv.y<0.0||uv.y>1.0) break;
      float sz = viewPos(uv, depthAt(uv)).z;
      float diff = sz - Q.z;
      if(diff > 0.0 && diff < stepLen*1.5+0.4){
        vec3 lo = prev, hi = Q;
        for(int j=0;j<4;j++){
          vec3 m = (lo+hi)*0.5;
          vec4 mc = uProj*vec4(m,1.0);
          uv = mc.xy/mc.w*0.5+0.5;
          if(viewPos(uv, depthAt(uv)).z > m.z) hi = m; else lo = m;
        }
        if(depthAt(uv) >= 0.9999) break;
        vec2 e = smoothstep(0.0,0.1,uv)*smoothstep(0.0,0.1,1.0-uv);
        float fres = 0.25 + 0.75*pow(1.0-max(dot(-V,N),0.0), 3.0);
        oSSR = vec4(min(textureLod(uColorTex, uv, 0.0).rgb, vec3(8.0)), clamp(refl*fres*e.x*e.y*(1.0-nb.b*1.6)*1.4, 0.0, 0.92));
        break;
      }
    }
  }
#endif

#ifdef VOLUMETRIC
  {
    vec3 W = (uInvView*vec4(P,1.0)).xyz;
    vec3 ray = W-uCam;
    float len = length(ray);
    vec3 dir = ray/len;
    float maxLen = min(sky ? 220.0 : len, 220.0);
    float ds = maxLen/float(FOG_N);
    float cosT = dot(dir,uSunDir);
    float g = 0.6;
    float phase = (1.0-g*g)/pow(1.0+g*g-2.0*g*cosT, 1.5)*0.25;
    float T = 1.0;
    vec3 acc = vec3(0.0);
    for(int i=0;i<FOG_N;i++){
      float t = (float(i)+jitter)*ds;
      vec3 p = uCam + dir*t;
      float n = textureLod(uNoise, p.xz*0.009 + vec2(uTime*0.012, p.y*0.02), 0.0).g;
      float dens = uFogDensity * exp(-max(p.y-uFogHeight,0.0)*0.09) * (0.3+1.4*n);
      float sh = 1.0;
      vec4 s = uShadowMat*vec4(p,1.0);
      vec3 c = s.xyz*0.5+0.5;
      if(all(greaterThan(c,vec3(0.0))) && all(lessThan(c,vec3(1.0)))) sh = textureLod(uShadow, c, 0.0);
      float a = 1.0-exp(-dens*ds);
      acc += T*a*(uFogColor + uSunColor*phase*sh*0.55);
      T *= 1.0-a;
    }
    for(int i=0;i<8;i++){ // analytic in-scattering halos around lamps
      if(uLightPos[i].w <= 0.0) continue;
      vec3 q = uCam-uLightPos[i].xyz;
      float b = dot(dir,q), c = dot(q,q)-b*b+0.6;
      float s = inversesqrt(max(c,0.01));
      float L = s*(atan((maxLen+b)*s)-atan(b*s));
      acc += uLightCol[i]*L*uFogDensity*0.22*exp(-sqrt(c)*0.14);
    }
    oFog = vec4(acc, T);
  }
#else
  {
    float len = sky ? 220.0 : min(length(P), 220.0);
    float T = exp(-len*uFogDensity*0.8);
    oFog = vec4(uFogColor*(1.0-T), T);
  }
#endif
}`;

export const COMPOSITE_FS = COMMON + `
out vec4 oColor;
uniform sampler2D uColorTex, uSSRTex, uFogTex, uAOTex;
uniform vec2 uTexel;
void main(){
  vec3 col = texture(uColorTex, vUv).rgb;
  float d = depthAt(vUv);
  vec2 o = uTexel*1.5;
  vec2 k[4] = vec2[4](vec2(-o.x,-o.y*0.4), vec2(o.x*0.4,-o.y), vec2(o.x,o.y*0.4), vec2(-o.x*0.4,o.y));
  float ao = 0.0; vec4 ssr = vec4(0.0), fog = vec4(0.0);
  float rough = texture(uNormal, vUv).b;
  for(int i=0;i<4;i++){
    ao += texture(uAOTex, vUv+k[i]).r;
    vec4 s = texture(uSSRTex, vUv+k[i]*(0.6+rough*7.0));
    ssr += vec4(s.rgb*s.a, s.a);
    fog += texture(uFogTex, vUv+k[i]);
  }
  ao *= 0.25; fog *= 0.25; ssr *= 0.25;
  if(d < 0.9999){
    col *= ao;
    col = col*(1.0-ssr.a*0.75) + ssr.rgb;
  } else { fog.rgb *= 0.55; fog.a = mix(1.0, fog.a, 0.55); }
  oColor = vec4(col*fog.a + fog.rgb, 1.0);
}`;

export const DOWN_FS = `
in vec2 vUv;
out vec4 oColor;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uThreshold;
void main(){
  vec3 c = vec3(0.0);
  c += texture(uTex, vUv+uTexel*vec2(-1,-1)).rgb;
  c += texture(uTex, vUv+uTexel*vec2( 1,-1)).rgb;
  c += texture(uTex, vUv+uTexel*vec2(-1, 1)).rgb;
  c += texture(uTex, vUv+uTexel*vec2( 1, 1)).rgb;
  c *= 0.25;
  if(uThreshold > 0.0){
    float l = max(c.r, max(c.g,c.b));
    c *= max(l-uThreshold, 0.0)/max(l,1e-4);
    c = min(c, vec3(12.0));
  }
  oColor = vec4(c,1.0);
}`;

/** motion blur, raindrop refraction, bloom, ACES, grading */
export const FINAL_FS = COMMON + `
out vec4 oColor;
uniform sampler2D uHdr, uBloom;
uniform mat4 uPrevViewProj, uInvViewProj;
uniform float uBlur, uRain, uTime, uExposure, uBloomAmt, uNitro, uAces;
uniform vec2 uRes;
float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1)))*45758.5453); }
vec3 drops(vec2 uv, float scale, float speed){
  vec2 p = uv*vec2(uRes.x/uRes.y,1.0)*scale;
  p.y += uTime*speed;
  vec2 id = floor(p), f = fract(p)-0.5;
  float h = hash(id);
  if(h < 0.87) return vec3(0.0);
  float life = fract(uTime*(0.12+h*0.2)+h*7.0);
  vec2 c = (vec2(hash(id+1.7), hash(id+4.2))-0.5)*0.5;
  vec2 q = (f-c)*vec2(1.0, speed>0.0?0.75:1.0);
  float r = 0.1+0.16*hash(id+9.1);
  float m = smoothstep(r, r*0.6, length(q))*smoothstep(1.0,0.6,life);
  return vec3(q/r*m, m);
}
void main(){
  vec2 uv = vUv;
  float wet = 0.0; vec2 bend = vec2(0.0);
#ifdef RAINDROPS
  if(uRain > 0.0){
    vec3 a = drops(vUv, 9.0, 0.0), b = drops(vUv+0.37, 17.0, 0.0), c = drops(vUv+0.11, 6.0, 0.35);
    bend = a.xy+b.xy*0.7+c.xy;
    wet = clamp(a.z+b.z+c.z,0.0,1.0)*uRain;
    uv -= bend*0.035*uRain;
  }
#endif
  vec3 col = texture(uHdr, uv).rgb;
  vec4 nb = texture(uNormal, vUv);
#ifdef MOTIONBLUR
  if(nb.a < 0.5){
    float d = depthAt(uv);
    vec4 w = uInvViewProj*vec4(uv*2.0-1.0, d*2.0-1.0, 1.0);
    w /= w.w;
    vec4 pc = uPrevViewProj*w;
    vec2 vel = (uv - (pc.xy/pc.w*0.5+0.5))*uBlur;
    float l = length(vel);
    if(l > 0.05) vel *= 0.05/l;
    if(l > 0.001){
      float j = hash(vUv+fract(uTime))-0.5;
      float n = 1.0;
      for(int i=0;i<6;i++){
        vec2 s = uv - vel*((float(i)+0.5+j)/6.0-0.5);
        if(texture(uNormal, s).a < 0.5){ col += texture(uHdr, s).rgb; n += 1.0; }
      }
      col /= n;
    }
  }
#endif
  if(uNitro > 0.0){
    vec2 c = vUv-0.5;
    float r = dot(c,c);
    col.r = mix(col.r, texture(uHdr, uv-c*0.012*uNitro).r, r*3.0);
    col.b = mix(col.b, texture(uHdr, uv+c*0.012*uNitro).b, r*3.0);
  }
  col *= 1.0 + wet*0.18;
  col += vec3(0.5,0.6,0.8)*wet*smoothstep(0.55,0.95,dot(normalize(bend+1e-4), vec2(-0.5,0.8)))*0.12;
#ifdef BLOOM
  col += texture(uBloom, uv).rgb*uBloomAmt;
#endif
  col *= uExposure;
  if(uAces > 0.5) col = clamp((col*(2.51*col+0.03))/(col*(2.43*col+0.59)+0.14), 0.0, 1.0);
  else col = clamp(col, 0.0, 1.0);
  col = pow(col, vec3(1.0/2.2));
  vec2 c = vUv-0.5;
  col *= 1.0 - dot(c,c)*0.45;
  col += (hash(vUv*913.0+fract(uTime))-0.5)/90.0;
  oColor = vec4(col, 1.0);
}`;

export const FXAA_FS = `
in vec2 vUv;
out vec4 oColor;
uniform sampler2D uTex;
uniform vec2 uTexel;
float lum(vec3 c){ return dot(c, vec3(0.299,0.587,0.114)); }
void main(){
  vec3 m = texture(uTex,vUv).rgb;
  float nw = lum(texture(uTex,vUv+uTexel*vec2(-0.6,-0.6)).rgb), ne = lum(texture(uTex,vUv+uTexel*vec2(0.6,-0.6)).rgb);
  float sw = lum(texture(uTex,vUv+uTexel*vec2(-0.6,0.6)).rgb), se = lum(texture(uTex,vUv+uTexel*vec2(0.6,0.6)).rgb);
  float lm = lum(m);
  float mn = min(lm, min(min(nw,ne),min(sw,se))), mx = max(lm, max(max(nw,ne),max(sw,se)));
  if(mx-mn < 0.06){ oColor = vec4(m,1); return; }
  vec2 dir = vec2(-((nw+ne)-(sw+se)), (nw+sw)-(ne+se));
  dir = clamp(dir/(min(abs(dir.x),abs(dir.y))+0.03), -4.0, 4.0)*uTexel;
  vec3 a = 0.5*(texture(uTex,vUv-dir/6.0).rgb + texture(uTex,vUv+dir/6.0).rgb);
  vec3 b = a*0.5 + 0.25*(texture(uTex,vUv-dir*0.5).rgb + texture(uTex,vUv+dir*0.5).rgb);
  float lb = lum(b);
  oColor = vec4(lb<mn||lb>mx ? a : b, 1.0);
}`;

/** rain streaks / snow / dust drawn as lines around the camera */
export const PARTICLE_VS = `
layout(location=0) in vec4 aSeed;
uniform mat4 uViewProj;
uniform vec3 uCam, uVel;
uniform float uTime, uLen;
out float vA;
void main(){
  vec3 box = vec3(50.0, 24.0, 50.0);
  vec3 p = aSeed.xyz*box + uVel*uTime;
  p = mod(p - uCam + box*0.5, box) - box*0.5 + uCam;
  p += normalize(uVel)*uLen*aSeed.w;
  vA = 1.0-aSeed.w;
  gl_Position = uViewProj*vec4(p,1.0);
}`;
export const PARTICLE_FS = `
in float vA;
layout(location=0) out vec4 oColor;
layout(location=1) out vec4 oNormal;
uniform vec3 uColor;
void main(){ oColor = vec4(uColor*(0.35+vA), 1.0); oNormal = vec4(0.0); }`;
