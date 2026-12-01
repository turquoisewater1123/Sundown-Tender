// Sample the original art in face-relative coordinates. Outside the head and
// shoulders the lookup is exactly the original pixel, so the room stays still.
const vertex = `
attribute vec2 corner;
varying vec2 uv;
void main() {
    uv = vec2(.5 + .5*corner.x, .5 - .5*corner.y);
    gl_Position = vec4(corner,0.,1.);
}`;
const fragment = `
precision highp float;
uniform sampler2D art;
uniform vec2 size;
uniform vec4 eyes;
uniform vec2 blinkEnabled;
uniform float t;
varying vec2 uv;

float region(vec2 p, vec2 center, vec2 radius) {
    return 1. - smoothstep(.28, 1., length((p-center)/radius));
}
float blink(float phase) {
    return smoothstep(0.,.10,phase)*(1.-smoothstep(.115,.29,phase));
}
// Piecewise inverse map: the eye opening contracts toward the lower lid.
// The skin immediately above and below fills the vacated space.
float lidOffset(vec2 p,float close) {
    float edge = 1.-smoothstep(.185,.32,abs(p.x));
    float k = close*edge;
    float top = -.12, bottom = .12;
    float a = mix(top,.043,k), b = mix(bottom,.055,k);
    if (p.y < -.25 || p.y > .24 || k <= 0.) return 0.;
    float original = p.y < a ? mix(-.25,top,(p.y+.25)/(a+.25))
                   : p.y < b ? mix(top,bottom,(p.y-a)/(b-a))
                   : mix(bottom,.24,(p.y-b)/(.24-b));
    return original-p.y;
}
void main() {
    vec2 left = eyes.xy*size, right = eyes.zw*size;
    vec2 axis = right-left;
    float gap = max(1.,length(axis));
    vec2 across = axis/gap, down = vec2(-across.y,across.x);
    vec2 delta = uv*size-(left+right)*.5;
    vec2 p = vec2(dot(delta,across),dot(delta,down))/gap;
    float breath = sin(t*1.30);
    float head = region(p,vec2(0.,-.22),vec2(1.5,1.8));
    float chest = region(p,vec2(0.,2.55),vec2(1.92,2.28));
    p -= head*vec2(.026*sin(t*.91),-.025*breath);
    p.y += .063*breath*chest;
    p.x -= .017*breath*chest*clamp(p.x,-1.,1.);
    float activeEye = p.x < 0. ? blinkEnabled.x : blinkEnabled.y;
    float closed = activeEye * (blink(mod(t+3.8,5.7))+blink(mod(t+.25,9.1)));
    p.y += lidOffset(vec2(abs(p.x)-.5,p.y), min(closed,1.));
    vec2 samplePixel = (left+right)*.5 + gap*(p.x*across+p.y*down);
    gl_FragColor = texture2D(art,samplePixel/size);
}`;

let faceMap;
export function characterWallpaper(stage, still, url, {keepFaceVisible=false}={}) {
    let live = true, playing = false, frame = 0, elapsed = 0, previous = 0, lastDraw = 0;
    let gl, canvas, time, framing;
    const originalPosition=still.style.objectPosition;
    function draw(now) {
        if (!playing || !gl) return;
        if (previous) elapsed += Math.min(now-previous,100);
        previous = now;
        if (!lastDraw || now-lastDraw >= 1000/25) {
            gl.uniform1f(time,elapsed/1000);
            gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
            lastDraw = now;
        }
        frame = requestAnimationFrame(draw);
    }
    function dispose() {
        live = false;
        cancelAnimationFrame(frame);
        framing?.disconnect();
        if (framing) still.style.objectPosition=originalPosition;
        canvas?.remove();
        if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
        gl = null;
    }
    async function init() {
        faceMap ??= fetch('wallpaper-faces.json').then(r=>{
            if (!r.ok) throw Error('Wallpaper landmarks unavailable');
            return r.json();
        }).catch(e=>{faceMap=undefined;throw e});
        const anchors = (await faceMap)[url];
        if (!anchors || !live) return;
        await still.decode();
        if (!live) return;
        canvas = document.createElement('canvas');
        canvas.className = 'ambient-character';
        if (keepFaceVisible) {
            // A landscape portrait cropped to a phone can otherwise animate a face outside the screen.
            const focus=[(anchors[0]+anchors[2])/2,(anchors[1]+anchors[3])/2];
            const initial=getComputedStyle(still).objectPosition.split(' ').map(n=>parseFloat(n)/100);
            function fit() {
                const w=still.clientWidth, h=still.clientHeight;
                if (!w || !h) return;
                const scale=Math.max(w/still.naturalWidth,h/still.naturalHeight);
                const position=[still.naturalWidth,still.naturalHeight].map((size,i)=>{
                    const box=i===0 ? w : h, full=size*scale, crop=full-box;
                    const base=Number.isFinite(initial[i]) ? initial[i] : .5;
                    const visible=(full*focus[i]-crop*base)/box;
                    if (crop<1 || (visible>=.18 && visible<=.82)) return base;
                    return Math.max(0,Math.min(1,(full*focus[i]-box*(i===0 ? .5 : .35))/crop));
                }).map(n=>n*100+'%').join(' ');
                still.style.objectPosition=canvas.style.objectPosition=position;
            }
            fit();
            framing=new ResizeObserver(fit);
            framing.observe(still);
        }
        const scale = Math.min(1,1200/Math.max(still.naturalWidth,still.naturalHeight));
        canvas.width = Math.round(still.naturalWidth*scale);
        canvas.height = Math.round(still.naturalHeight*scale);
        gl = canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,stencil:false});
        if (!gl) return;
        const program = gl.createProgram();
        for (const [kind,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
            const shader = gl.createShader(kind);
            gl.shaderSource(shader,source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
            gl.attachShader(program,shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
        const corner = gl.getAttribLocation(program,'corner');
        gl.enableVertexAttribArray(corner);
        gl.vertexAttribPointer(corner,2,gl.FLOAT,false,0,0);
        gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
        for (const param of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,param,gl.CLAMP_TO_EDGE);
        for (const param of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,param,gl.LINEAR);
        // Resample once. Also works on Android WebViews without ImageBitmap resize support.
        const texture = document.createElement('canvas');
        texture.width=canvas.width;
        texture.height=canvas.height;
        texture.getContext('2d').drawImage(still,0,0,texture.width,texture.height);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,texture);
        gl.uniform2f(gl.getUniformLocation(program,'size'),still.naturalWidth,still.naturalHeight);
        gl.uniform4fv(gl.getUniformLocation(program,'eyes'),anchors.slice(0,4));
        const firstEye = anchors[4] ?? 1;
        gl.uniform2f(gl.getUniformLocation(program,'blinkEnabled'),firstEye,anchors[5] ?? firstEye);
        time = gl.getUniformLocation(program,'t');
        gl.uniform1f(time,0);
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
        canvas.addEventListener('webglcontextlost',dispose,{once:true});
        stage.append(canvas);
        if (playing) frame=requestAnimationFrame(draw);
    }
    void init().catch(dispose);
    return {dispose, setPlaying(value) {
        if (playing===value || !live) return;
        playing=value;
        previous=0;
        cancelAnimationFrame(frame);
        if (playing && time) frame=requestAnimationFrame(draw);
    }};
}
