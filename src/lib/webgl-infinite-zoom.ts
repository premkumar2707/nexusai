/**
 * High-Performance Single-Pass WebGL 2 Endless Zoom Ring Engine
 *
 * Implements:
 * - Single-pass GLSL ES 3.00 fragment shader sampling 3 nested pictures (k, k+1, k+2)
 *   with 2^f magnification, 3% soft edge feathering closing over f ∈ [0.72, 1.0],
 *   trilinear mipmaps (bias -0.5), clamped local-contrast firming (0..1.4),
 *   0.45s resolution upgrade crossfade, and animated water ripples.
 * - Progressive multi-resolution streaming (512 -> 1024 -> 2048 / 4096) with
 *   pre-allocated 4096px texture pool (5 textures), incremental strip upload
 *   (128 rows/frame for 4096, 256 for 2048; 2 strips on 60Hz), and 4-band
 *   GPU half-size mipmap generation so frames stay locked at 120 FPS.
 * - Continuous velocity/drift physics (T = 4.1 start, 0.085 pics/s drift,
 *   ±3.2 clamp, 1.6/s fast decay, 0.8/s slow decay, directional drift memory).
 */

import {
  getDominantPictureIndex,
  getInterpolatedHeightMeters,
  getRingImageUrl,
  RING_CHAPTERS,
  RING_COUNT,
  RING_PICTURES,
  ringDistance,
  signedRingOffset,
  wrapRingIndex,
  type RingImageSize,
} from './infinite-ring-data.ts';

export interface RingEngineSnapshot {
  t: number;
  dominantIndex: number;
  nextIndex: number;
  chapterIndex: number;
  heightMeters: number;
  speed: number;
  paused: boolean;
  ready: boolean;
  loadProgress: number; // 0..1
  hasInteracted: boolean;
}

export interface RingEngineCallbacks {
  onLoadProgress?: (progress: number) => void;
  onReady?: () => void;
  onStateChange?: (snapshot: RingEngineSnapshot) => void;
}

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
void main() {
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}
`;

const DOWNSAMPLE_FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform float uSrcLevel;
uniform vec2 uDstSize;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uDstSize;
  outColor = textureLod(uSrc, uv, uSrcLevel);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uFrac;          // f in [0, 1)
uniform float uTime;          // seconds
uniform float uReducedMotion; // 0.0 or 1.0

// 3 active concentric pictures: slot 0 = k, slot 1 = k+1, slot 2 = k+2
uniform sampler2D uTex0;
uniform sampler2D uTex1;
uniform sampler2D uTex2;
uniform sampler2D uPrev0;
uniform sampler2D uPrev1;
uniform sampler2D uPrev2;

uniform vec3 uTexRes;   // resolution (512/1024/2048/4096) of current texture per slot
uniform vec3 uPrevRes;  // resolution of previous texture per slot
uniform vec3 uFade;     // 0..1 crossfade from prev -> current per slot

// Water region per slot: (top, halfWidth, widening, enabled)
uniform vec4 uWater0;
uniform vec4 uWater1;
uniform vec4 uWater2;
uniform vec3 uWorldTint;

out vec4 outColor;

vec3 sampleFirmed(sampler2D tex, vec2 uv, float texRes, float screenSide) {
  float lod = max(0.0, log2(max(1.0, texRes / max(1.0, screenSide))) - 0.5);
  vec3 c = textureLod(tex, uv, lod).rgb;

  // Firming strength: 0 when 1 texel <= 0.7 screen pixels, rising smoothly to 1.4
  float pxPerTexel = screenSide / max(1.0, texRes);
  float strength = clamp((pxPerTexel - 0.7) * 1.4, 0.0, 1.4);

  if (strength > 0.002) {
    float stepUv = 1.0 / max(1.0, texRes);
    vec3 n = textureLod(tex, uv + vec2(0.0, -stepUv), lod).rgb;
    vec3 s = textureLod(tex, uv + vec2(0.0,  stepUv), lod).rgb;
    vec3 e = textureLod(tex, uv + vec2( stepUv, 0.0), lod).rgb;
    vec3 w = textureLod(tex, uv + vec2(-stepUv, 0.0), lod).rgb;
    vec3 avg4 = 0.25 * (n + s + e + w);
    vec3 lo = min(c, min(min(n, s), min(e, w)));
    vec3 hi = max(c, max(max(n, s), max(e, w)));
    c = clamp(c + (c - avg4) * strength, lo, hi);
  }
  return c;
}

vec3 sampleLayer(
  sampler2D curTex,
  sampler2D prevTex,
  float curRes,
  float prevRes,
  float fade,
  vec4 water,
  vec2 uv,
  float screenSide
) {
  vec2 sampleUv = uv;
  float glint = 0.0;

  if (water.w > 0.5 && uReducedMotion < 0.5) {
    // Die away cleanly near both outer [0,1] border and inner [0.25,0.75] join
    float outerMargin = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    float outerFade = smoothstep(0.02, 0.075, outerMargin);

    float innerDist = max(abs(uv.x - 0.5), abs(uv.y - 0.5)) - 0.25;
    float innerFade = smoothstep(0.015, 0.075, innerDist);

    float yAbove = uv.y - water.x;
    float topFade = smoothstep(0.0, 0.04, yAbove);
    float halfW = water.y + water.z * max(0.0, yAbove);
    float sideFade = 1.0 - smoothstep(max(0.0, halfW - 0.06), halfW, abs(uv.x - 0.5));

    float mask = outerFade * innerFade * topFade * sideFade;
    if (mask > 0.001) {
      float depthScale = mix(0.65, 1.35, clamp(yAbove * 3.0, 0.0, 1.0));
      float w1 = sin(uv.y * 210.0 - uTime * 1.45 + sin(uv.x * 24.0 + uTime * 0.4) * 1.5);
      float w2 = sin(uv.y * 340.0 + uTime * 0.95 - cos(uv.x * 41.0 - uTime * 0.55) * 1.2);
      float ripple = (w1 * 0.65 + w2 * 0.35);

      // Fraction-of-a-pixel displacement in screen space
      float pxToUv = 1.0 / max(1.0, screenSide);
      sampleUv.x += ripple * 0.85 * pxToUv * depthScale * mask;
      sampleUv.y += w2 * 0.38 * pxToUv * depthScale * mask;
      glint = max(0.0, ripple) * mask * 0.022;
    }
  }

  vec3 col = sampleFirmed(curTex, sampleUv, curRes, screenSide);
  if (fade < 0.999) {
    vec3 prevCol = sampleFirmed(prevTex, sampleUv, prevRes, screenSide);
    col = mix(prevCol, col, fade);
  }
  col += vec3(1.0, 0.92, 0.76) * glint;
  return col;
}

void main() {
  // Screen pixel with top-left origin
  vec2 px = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
  vec2 center = uResolution * 0.5;
  float baseSide = max(uResolution.x, uResolution.y);
  float side0 = baseSide * exp2(uFrac);
  float side1 = side0 * 0.5;
  float side2 = side0 * 0.25;

  vec2 uv0 = (px - center) / side0 + 0.5;
  vec2 uv1 = (uv0 - 0.5) * 2.0 + 0.5;
  vec2 uv2 = (uv0 - 0.5) * 4.0 + 0.5;

  float m2 = min(min(uv2.x, 1.0 - uv2.x), min(uv2.y, 1.0 - uv2.y));
  float m1 = min(min(uv1.x, 1.0 - uv1.x), min(uv1.y, 1.0 - uv1.y));

  const float FEATHER = 0.03;
  // Layer 1's soft edge closes smoothly to 0 as f goes from 0.72 to 1.0
  float feather1 = FEATHER * (1.0 - smoothstep(0.72, 1.0, uFrac));

  vec3 color;
  if (m2 >= FEATHER) {
    color = sampleLayer(uTex2, uPrev2, uTexRes.z, uPrevRes.z, uFade.z, uWater2, uv2, side2);
  } else if (m2 > 0.0) {
    float a2 = smoothstep(0.0, FEATHER, m2);
    vec3 c2 = sampleLayer(uTex2, uPrev2, uTexRes.z, uPrevRes.z, uFade.z, uWater2, uv2, side2);
    vec3 c1 = sampleLayer(uTex1, uPrev1, uTexRes.y, uPrevRes.y, uFade.y, uWater1, uv1, side1);
    color = mix(c1, c2, a2);
  } else if (m1 >= feather1 && m1 > 0.0) {
    color = sampleLayer(uTex1, uPrev1, uTexRes.y, uPrevRes.y, uFade.y, uWater1, uv1, side1);
  } else if (m1 > 0.0) {
    float a1 = feather1 > 1e-5 ? smoothstep(0.0, feather1, m1) : 1.0;
    vec3 c1 = sampleLayer(uTex1, uPrev1, uTexRes.y, uPrevRes.y, uFade.y, uWater1, uv1, side1);
    vec3 c0 = sampleLayer(uTex0, uPrev0, uTexRes.x, uPrevRes.x, uFade.x, uWater0, uv0, side0);
    color = mix(c0, c1, a1);
  } else {
    color = sampleLayer(uTex0, uPrev0, uTexRes.x, uPrevRes.x, uFade.x, uWater0, uv0, side0);
  }

  color = clamp(color * uWorldTint + vec3(0.012, 0.014, 0.018), 0.0, 1.0);
  outColor = vec4(color, 1.0);
}
`;

interface TextureRecord {
  tex: WebGLTexture;
  size: RingImageSize;
  fromPool4096: boolean;
}

interface PictureSlotState {
  base512: TextureRecord | null;
  mid1024: TextureRecord | null;
  sharp: TextureRecord | null;
  // Currently displayed & crossfade state
  active: TextureRecord | null;
  prev: TextureRecord | null;
  fadeStartMs: number;
  // In-flight download guards
  loading1024: boolean;
  sharpAbort: AbortController | null;
  sharpTargetSize: RingImageSize | null;
}

interface StripUploadJob {
  pictureIndex: number;
  size: 2048 | 4096;
  bitmap: ImageBitmap;
  tex: WebGLTexture;
  fromPool4096: boolean;
  rowsUploaded: number;
  stage: 'upload' | 'mip1' | 'mipRest';
  mipBand: number; // 0..3 for 4-band level-1 mip build
  cancelled: boolean;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Unable to create WebGL shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'Unknown shader compile error';
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Unable to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Unknown program link error';
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

function allocateMipTexture(gl: WebGL2RenderingContext, size: number): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Unable to allocate WebGL texture');
  const levels = Math.floor(Math.log2(size)) + 1;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, size, size);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

function isPhoneDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const minDim = Math.min(window.innerWidth, window.innerHeight);
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  return coarse && minDim < 600;
}

export class WebGLInfiniteZoomEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private fallbackCtx2d: CanvasRenderingContext2D | null = null;
  private fallbackImages: Array<HTMLImageElement | null> = Array.from({ length: RING_COUNT }, () => null);

  private mainProg: WebGLProgram | null = null;
  private downsampleProg: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private mipFbo: WebGLFramebuffer | null = null;
  private dummyTex: WebGLTexture | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private dsUniforms: Record<string, WebGLUniformLocation | null> = {};

  private slots: PictureSlotState[] = [];
  private pool4096: WebGLTexture[] = [];
  private uploadQueue: StripUploadJob[] = [];
  private active1024Downloads = 0;
  private activeSharpDownloads = 0;

  // Physics state (calm, readable idle drift; scrolling drives rapid zoom)
  private t = 4.02;
  private speed = 0.022;
  private driftDirection = 1;
  private paused = false;
  private reducedMotion = false;
  private hasInteracted = false;
  private ready = false;
  private loadProgress = 0;

  // Refresh-rate estimate for strip cadence
  private avgFrameMs = 8.3;
  private lastRafMs = 0;
  private startMs = 0;
  private rafId = 0;
  private disposed = false;
  private inputLocked = false;
  private callbacks: RingEngineCallbacks;

  // State change throttling for React UI
  private lastPublishedHeight = -1;
  private lastPublishedDominant = -1;
  private lastPublishedPaused = false;
  private lastPublishedInteracted = false;

  // Drag tracking
  private dragging = false;
  private lastDragY = 0;

  constructor(canvas: HTMLCanvasElement, callbacks: RingEngineCallbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.reducedMotion =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    this.speed = this.reducedMotion ? 0 : 0.022;

    this.slots = Array.from({ length: RING_COUNT }, () => ({
      base512: null,
      mid1024: null,
      sharp: null,
      active: null,
      prev: null,
      fadeStartMs: 0,
      loading1024: false,
      sharpAbort: null,
      sharpTargetSize: null,
    }));

    this.initRenderer();
    this.resize();
    this.bindEvents();
    this.startMs = performance.now();
    this.lastRafMs = this.startMs;

    void this.preloadAll512();
    this.rafId = requestAnimationFrame(this.tick);
  }

  public setInputLocked(locked: boolean): void {
    this.inputLocked = locked;
    if (locked) {
      this.dragging = false;
      this.canvas.style.cursor = 'default';
    } else {
      this.canvas.style.cursor = 'grab';
    }
  }

  public pushSpeed(delta: number, markInteraction = true): void {
    if (markInteraction) this.markInteracted();
    if (Math.abs(delta) > 0.001) {
      this.driftDirection = delta > 0 ? 1 : -1;
      this.paused = false;
    }
    this.speed = Math.max(-4.8, Math.min(4.8, this.speed + delta));
    this.publishState(true);
  }

  public jumpToChapter(chapterIndex: number): void {
    const target = RING_CHAPTERS[chapterIndex];
    if (!target) return;
    this.markInteracted();
    this.paused = false;
    this.t = target.startPicture - 1 + 0.15;
    this.speed = 0.28;
    this.driftDirection = 1;
    this.publishState(true);
  }

  public togglePause(): void {
    this.markInteracted();
    this.paused = !this.paused;
    if (this.paused) {
      this.speed = 0;
    } else if (!this.reducedMotion) {
      this.speed = 0.024 * this.driftDirection;
    }
    this.publishState(true);
  }

  public getSnapshot(): RingEngineSnapshot {
    const dominantIndex = getDominantPictureIndex(this.t);
    const nextIndex = wrapRingIndex(dominantIndex + 1);
    return {
      t: this.t,
      dominantIndex,
      nextIndex,
      chapterIndex: RING_PICTURES[dominantIndex].chapterIndex,
      heightMeters: getInterpolatedHeightMeters(this.t),
      speed: this.speed,
      paused: this.paused,
      ready: this.ready,
      loadProgress: this.loadProgress,
      hasInteracted: this.hasInteracted,
    };
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.unbindEvents();

    for (const slot of this.slots) {
      slot.sharpAbort?.abort();
      if (this.gl) {
        if (slot.base512) this.gl.deleteTexture(slot.base512.tex);
        if (slot.mid1024) this.gl.deleteTexture(slot.mid1024.tex);
        if (slot.sharp) this.gl.deleteTexture(slot.sharp.tex);
      }
    }
    for (const job of this.uploadQueue) {
      job.cancelled = true;
      job.bitmap.close();
      if (this.gl && !job.fromPool4096) this.gl.deleteTexture(job.tex);
    }
    this.uploadQueue = [];

    if (this.gl) {
      for (const tex of this.pool4096) this.gl.deleteTexture(tex);
      this.pool4096 = [];
      if (this.dummyTex) this.gl.deleteTexture(this.dummyTex);
      if (this.mipFbo) this.gl.deleteFramebuffer(this.mipFbo);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      if (this.mainProg) this.gl.deleteProgram(this.mainProg);
      if (this.downsampleProg) this.gl.deleteProgram(this.downsampleProg);
    }
  }

  private initRenderer(): void {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      this.fallbackCtx2d = this.canvas.getContext('2d');
      return;
    }

    this.gl = gl;
    this.mainProg = createProgram(gl, VERT_SRC, FRAG_SRC);
    this.downsampleProg = createProgram(gl, VERT_SRC, DOWNSAMPLE_FRAG_SRC);
    this.vao = gl.createVertexArray();
    this.mipFbo = gl.createFramebuffer();

    // 1x1 deep midnight dummy texture (#0d1420)
    const dummy = gl.createTexture();
    if (dummy) {
      gl.bindTexture(gl.TEXTURE_2D, dummy);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([13, 20, 32, 255])
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      this.dummyTex = dummy;
    }

    const names = [
      'uResolution',
      'uFrac',
      'uTime',
      'uReducedMotion',
      'uTex0',
      'uTex1',
      'uTex2',
      'uPrev0',
      'uPrev1',
      'uPrev2',
      'uTexRes',
      'uPrevRes',
      'uFade',
      'uWater0',
      'uWater1',
      'uWater2',
      'uWorldTint',
    ];
    for (const name of names) {
      this.uniforms[name] = gl.getUniformLocation(this.mainProg, name);
    }
    this.dsUniforms = {
      uSrc: gl.getUniformLocation(this.downsampleProg, 'uSrc'),
      uSrcLevel: gl.getUniformLocation(this.downsampleProg, 'uSrcLevel'),
      uDstSize: gl.getUniformLocation(this.downsampleProg, 'uDstSize'),
    };

    // Pre-allocate 5 reusable 4096px textures while loader is up (if desktop GPU supports 4096)
    const maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (maxTexSize >= 4096 && !isPhoneDevice()) {
      for (let i = 0; i < 5; i++) {
        this.pool4096.push(allocateMipTexture(gl, 4096));
      }
    }
  }

  private desiredSharpSize(): RingImageSize {
    const w = this.canvas.width;
    const maxTex = this.gl ? (this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number) : 2048;
    if (w > 1100 && !isPhoneDevice() && maxTex >= 4096) return 4096;
    if (w > 560 && maxTex >= 2048) return 2048;
    return 1024;
  }

  private resize = (): void => {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    while (dpr > 0.75 && Math.round(vw * dpr) * Math.round(vh * dpr) > 9_500_000) {
      dpr = Math.max(0.75, Math.round((dpr - 0.25) * 100) / 100);
    }
    this.canvas.width = Math.round(vw * dpr);
    this.canvas.height = Math.round(vh * dpr);
    this.canvas.style.width = `${vw}px`;
    this.canvas.style.height = `${vh}px`;
  };

  private markInteracted(): void {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
    }
  }

  private onWheel = (e: WheelEvent): void => {
    if (this.inputLocked) return;
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= window.innerHeight;
    const clamped = Math.max(-280, Math.min(280, dy));
    this.pushSpeed(clamped * 0.0044, true);
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.inputLocked) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.dragging = true;
    this.lastDragY = e.clientY;
    this.canvas.style.cursor = 'grabbing';
    this.canvas.setPointerCapture?.(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging || this.inputLocked) return;
    const dy = this.lastDragY - e.clientY; // upward drag is positive -> dives inward
    this.lastDragY = e.clientY;
    if (Math.abs(dy) > 0) {
      this.pushSpeed(dy * 0.011, true);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    this.canvas.style.cursor = this.inputLocked ? 'default' : 'grab';
    try {
      this.canvas.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore if capture was already released
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.inputLocked) return;
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      this.pushSpeed(1.3, true);
    } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      this.pushSpeed(-1.3, true);
    } else if (e.key === ' ' || e.code === 'Space') {
      e.preventDefault();
      this.togglePause();
    }
  };

  private bindEvents(): void {
    this.canvas.style.cursor = 'grab';
    window.addEventListener('resize', this.resize, { passive: true });
    window.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('pointerup', this.onPointerUp, { passive: true });
    window.addEventListener('pointercancel', this.onPointerUp, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
  }

  private async fetchBitmap(
    url: string,
    signal?: AbortSignal
  ): Promise<ImageBitmap | HTMLImageElement> {
    if (typeof createImageBitmap === 'function') {
      const res = await fetch(url, { mode: 'cors', signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      return createImageBitmap(blob);
    }
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = url;
    });
  }

  private uploadImmediateTexture(
    source: ImageBitmap | HTMLImageElement,
    size: 512 | 1024
  ): TextureRecord | null {
    const gl = this.gl;
    if (!gl) return null;
    const tex = allocateMipTexture(gl, size);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    if ('close' in source && typeof source.close === 'function') {
      source.close();
    }
    return { tex, size, fromPool4096: false };
  }

  private promoteSlotTexture(index: number, nextRecord: TextureRecord): void {
    const slot = this.slots[index];
    const bestCurrent = slot.active;
    if (!bestCurrent || nextRecord.size > bestCurrent.size) {
      slot.prev = bestCurrent || nextRecord;
      slot.active = nextRecord;
      slot.fadeStartMs = performance.now();
    }
  }

  private async preloadAll512(): Promise<void> {
    let loaded = 0;
    // Order nearest to starting T = 4.1 first so visible pictures arrive instantaneously
    const indices = Array.from({ length: RING_COUNT }, (_, i) => i).sort(
      (a, b) => ringDistance(a, 4) - ringDistance(b, 4)
    );

    const concurrency = 6;
    let cursor = 0;

    const worker = async () => {
      while (!this.disposed) {
        const myPos = cursor++;
        if (myPos >= indices.length) break;
        const idx = indices[myPos];
        try {
          const url = getRingImageUrl(idx, 512);
          if (this.gl) {
            const bmp = await this.fetchBitmap(url);
            if (this.disposed) {
              if ('close' in bmp && typeof bmp.close === 'function') bmp.close();
              return;
            }
            const rec = this.uploadImmediateTexture(bmp, 512);
            if (rec) {
              this.slots[idx].base512 = rec;
              this.promoteSlotTexture(idx, rec);
            }
          } else {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            await new Promise<void>((res) => {
              img.onload = () => res();
              img.onerror = () => res();
              img.src = url;
            });
            this.fallbackImages[idx] = img;
          }
        } catch {
          // Non-fatal: continue loading remaining pictures
        } finally {
          loaded++;
          this.loadProgress = Math.min(1, loaded / RING_COUNT);
          this.callbacks.onLoadProgress?.(this.loadProgress);
          if (!this.ready && !this.disposed && loaded >= 6) {
            this.ready = true;
            this.callbacks.onReady?.();
            this.publishState(true);
          }
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    if (!this.disposed) {
      const wasReady = this.ready;
      this.ready = true;
      this.loadProgress = 1;
      this.callbacks.onLoadProgress?.(1);
      if (!wasReady) {
        this.callbacks.onReady?.();
      }
      this.publishState(true);
    }
  }

  private releaseTextureRecord(rec: TextureRecord): void {
    const gl = this.gl;
    if (!gl) return;
    if (rec.fromPool4096) {
      this.pool4096.push(rec.tex);
    } else {
      gl.deleteTexture(rec.tex);
    }
  }

  private recomputeBestActive(index: number): void {
    const slot = this.slots[index];
    const best = slot.sharp || slot.mid1024 || slot.base512;
    slot.active = best;
    slot.prev = best;
    slot.fadeStartMs = 0;
  }

  private scheduleStreaming(): void {
    if (!this.gl || !this.ready || this.disposed) return;

    const k = wrapRingIndex(Math.floor(this.t));
    const dir = this.speed < -0.02 ? -1 : this.speed > 0.02 ? 1 : this.driftDirection;
    const sharpTarget = this.desiredSharpSize();

    // 1. Evict distant textures & cancel stale sharp downloads
    for (let i = 0; i < RING_COUNT; i++) {
      const slot = this.slots[i];
      const dist = ringDistance(k, i);
      const signed = signedRingOffset(k, i) * dir; // positive = ahead, negative = behind

      // Drop 1024 beyond 13 away
      if (slot.mid1024 && dist > 13) {
        const rec = slot.mid1024;
        slot.mid1024 = null;
        this.recomputeBestActive(i);
        this.releaseTextureRecord(rec);
      }

      // Drop sharp textures beyond 3 away (6 for 2048)
      if (slot.sharp) {
        const maxKeep = slot.sharp.size === 2048 ? 6 : 3;
        if (dist > maxKeep) {
          const rec = slot.sharp;
          slot.sharp = null;
          this.recomputeBestActive(i);
          this.releaseTextureRecord(rec);
        }
      }

      // Abort in-flight sharp download if already more than 4 pictures behind
      if (slot.sharpAbort && signed < -4) {
        slot.sharpAbort.abort();
        slot.sharpAbort = null;
        slot.sharpTargetSize = null;
      }
    }

    // 2. Schedule 1024px (1 at a time, nearest first, up to 9 ahead & 5 behind)
    if (this.active1024Downloads === 0) {
      let bestIdx = -1;
      let bestScore = Infinity;
      for (let off = -5; off <= 9; off++) {
        const idx = wrapRingIndex(k + off * dir);
        const slot = this.slots[idx];
        if (!slot.mid1024 && !slot.loading1024) {
          const score = Math.abs(off) + (off < 0 ? 0.5 : 0);
          if (score < bestScore) {
            bestScore = score;
            bestIdx = idx;
          }
        }
      }
      if (bestIdx >= 0) {
        this.start1024Download(bestIdx);
      }
    }

    // 3. Schedule sharp tier (2048 or 4096) when not moving faster than 1.4 pics/sec
    if (
      (sharpTarget === 2048 || sharpTarget === 4096) &&
      Math.abs(this.speed) <= 1.4 &&
      this.activeSharpDownloads < 3 &&
      this.uploadQueue.length < 3
    ) {
      // Current picture, next 3 in travel direction, and 1 behind
      const sharpOffsets = [0, 1, 2, 3, -1];
      for (const off of sharpOffsets) {
        if (this.activeSharpDownloads >= 3) break;
        const idx = wrapRingIndex(k + off * dir);
        const slot = this.slots[idx];
        const alreadyHas = slot.sharp && slot.sharp.size >= sharpTarget;
        const alreadyQueued = this.uploadQueue.some((j) => j.pictureIndex === idx && !j.cancelled);
        if (!alreadyHas && !slot.sharpAbort && !alreadyQueued) {
          if (sharpTarget === 4096 && this.pool4096.length === 0) {
            break; // wait for a pooled 4096 texture to be recycled
          }
          this.startSharpDownload(idx, sharpTarget);
        }
      }
    }
  }

  private start1024Download(idx: number): void {
    const slot = this.slots[idx];
    slot.loading1024 = true;
    this.active1024Downloads++;

    this.fetchBitmap(getRingImageUrl(idx, 1024))
      .then((bmp) => {
        if (this.disposed || !this.gl) {
          if ('close' in bmp && typeof bmp.close === 'function') bmp.close();
          return;
        }
        const rec = this.uploadImmediateTexture(bmp, 1024);
        if (rec) {
          slot.mid1024 = rec;
          this.promoteSlotTexture(idx, rec);
        }
      })
      .catch(() => {
        // ignore transient network failures
      })
      .finally(() => {
        slot.loading1024 = false;
        this.active1024Downloads = Math.max(0, this.active1024Downloads - 1);
      });
  }

  private startSharpDownload(idx: number, size: 2048 | 4096): void {
    const slot = this.slots[idx];
    const ctrl = new AbortController();
    slot.sharpAbort = ctrl;
    slot.sharpTargetSize = size;
    this.activeSharpDownloads++;

    this.fetchBitmap(getRingImageUrl(idx, size), ctrl.signal)
      .then((source) => {
        if (this.disposed || !this.gl || ctrl.signal.aborted) {
          if ('close' in source && typeof source.close === 'function') source.close();
          return;
        }
        if (!('close' in source)) {
          return;
        }
        let tex: WebGLTexture;
        let fromPool4096 = false;
        if (size === 4096 && this.pool4096.length > 0) {
          tex = this.pool4096.pop()!;
          fromPool4096 = true;
        } else {
          tex = allocateMipTexture(this.gl, size);
        }
        this.uploadQueue.push({
          pictureIndex: idx,
          size,
          bitmap: source,
          tex,
          fromPool4096,
          rowsUploaded: 0,
          stage: 'upload',
          mipBand: 0,
          cancelled: false,
        });
      })
      .catch(() => {
        // aborted or network error
      })
      .finally(() => {
        if (slot.sharpAbort === ctrl) {
          slot.sharpAbort = null;
          slot.sharpTargetSize = null;
        }
        this.activeSharpDownloads = Math.max(0, this.activeSharpDownloads - 1);
      });
  }

  /**
   * Process one non-blocking GPU upload / mip-band slice per frame so 120 FPS never drops.
   */
  private stepStripUploads(): void {
    const gl = this.gl;
    if (!gl || this.uploadQueue.length === 0) return;

    const job = this.uploadQueue[0];
    if (job.cancelled) {
      job.bitmap.close();
      if (job.fromPool4096) this.pool4096.push(job.tex);
      else gl.deleteTexture(job.tex);
      this.uploadQueue.shift();
      return;
    }

    const is60Hz = this.avgFrameMs > 12.5;
    const stripsThisFrame = is60Hz ? 2 : 1;

    if (job.stage === 'upload') {
      const stripRows = job.size === 4096 ? 128 : 256;
      gl.bindTexture(gl.TEXTURE_2D, job.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, job.bitmap.width);

      for (let s = 0; s < stripsThisFrame && job.rowsUploaded < job.size; s++) {
        const y = job.rowsUploaded;
        const h = Math.min(stripRows, job.size - y);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, job.size, h, gl.RGBA, gl.UNSIGNED_BYTE, job.bitmap);
        job.rowsUploaded += h;
      }

      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);

      if (job.rowsUploaded >= job.size) {
        job.bitmap.close();
        job.stage = 'mip1';
        job.mipBand = 0;
      }
      return;
    }

    if (job.stage === 'mip1' && this.downsampleProg && this.mipFbo && this.vao) {
      const half = job.size >> 1;
      const bandH = half >> 2; // 4 bands across 4 frames
      const y = job.mipBand * bandH;

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.mipFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, job.tex, 1);
      gl.viewport(0, y, half, bandH);
      gl.useProgram(this.downsampleProg);
      gl.bindVertexArray(this.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, job.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
      gl.uniform1i(this.dsUniforms.uSrc, 0);
      gl.uniform1f(this.dsUniforms.uSrcLevel, 0.0);
      gl.uniform2f(this.dsUniforms.uDstSize, half, half);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.floor(Math.log2(job.size)));
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      job.mipBand++;
      if (job.mipBand >= 4) {
        job.stage = 'mipRest';
      }
      return;
    }

    if (job.stage === 'mipRest' && this.downsampleProg && this.mipFbo && this.vao) {
      const maxLevel = Math.floor(Math.log2(job.size));
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.mipFbo);
      gl.useProgram(this.downsampleProg);
      gl.bindVertexArray(this.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, job.tex);
      gl.uniform1i(this.dsUniforms.uSrc, 0);

      for (let lvl = 2; lvl <= maxLevel; lvl++) {
        const dstSize = Math.max(1, job.size >> lvl);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, lvl - 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, lvl - 1);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, job.tex, lvl);
        gl.viewport(0, 0, dstSize, dstSize);
        gl.uniform1f(this.dsUniforms.uSrcLevel, lvl - 1);
        gl.uniform2f(this.dsUniforms.uDstSize, dstSize, dstSize);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, maxLevel);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      // Commit finished sharp texture cleanly with 0.45s fade-in
      const slot = this.slots[job.pictureIndex];
      const oldSharp = slot.sharp;
      const rec: TextureRecord = {
        tex: job.tex,
        size: job.size,
        fromPool4096: job.fromPool4096,
      };
      slot.sharp = rec;
      this.promoteSlotTexture(job.pictureIndex, rec);
      if (oldSharp) {
        this.releaseTextureRecord(oldSharp);
      }
      this.uploadQueue.shift();
    }
  }

  private renderWebGL(nowMs: number): void {
    const gl = this.gl;
    if (!gl || !this.mainProg || !this.vao || !this.dummyTex) return;

    const k = Math.floor(this.t);
    const f = this.t - k;
    const indices = [wrapRingIndex(k), wrapRingIndex(k + 1), wrapRingIndex(k + 2)];

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.mainProg);
    gl.bindVertexArray(this.vao);

    gl.uniform2f(this.uniforms.uResolution, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uniforms.uFrac, f);
    gl.uniform1f(this.uniforms.uTime, (nowMs - this.startMs) * 0.001);
    gl.uniform1f(this.uniforms.uReducedMotion, this.reducedMotion ? 1.0 : 0.0);

    const texRes = [512, 512, 512];
    const prevRes = [512, 512, 512];
    const fades = [1, 1, 1];

    for (let s = 0; s < 3; s++) {
      const picIdx = indices[s];
      const slot = this.slots[picIdx];
      const cur = slot.active;
      const prev = slot.prev || cur;

      gl.activeTexture(gl.TEXTURE0 + s);
      gl.bindTexture(gl.TEXTURE_2D, cur ? cur.tex : this.dummyTex);
      gl.uniform1i(this.uniforms[`uTex${s}`], s);

      gl.activeTexture(gl.TEXTURE0 + 3 + s);
      gl.bindTexture(gl.TEXTURE_2D, prev ? prev.tex : this.dummyTex);
      gl.uniform1i(this.uniforms[`uPrev${s}`], 3 + s);

      texRes[s] = cur ? cur.size : 512;
      prevRes[s] = prev ? prev.size : 512;
      fades[s] =
        cur && prev && cur.tex !== prev.tex
          ? Math.min(1, Math.max(0, (nowMs - slot.fadeStartMs) / 450))
          : 1;

      const water = RING_PICTURES[picIdx].water;
      if (water) {
        gl.uniform4f(this.uniforms[`uWater${s}`], water.top, water.halfWidth, water.widening, 1.0);
      } else {
        gl.uniform4f(this.uniforms[`uWater${s}`], 1.0, 0.0, 0.0, 0.0);
      }
    }

    gl.uniform3f(this.uniforms.uTexRes, texRes[0], texRes[1], texRes[2]);
    gl.uniform3f(this.uniforms.uPrevRes, prevRes[0], prevRes[1], prevRes[2]);
    gl.uniform3f(this.uniforms.uFade, fades[0], fades[1], fades[2]);

    const curChapterIdx = RING_PICTURES[indices[0]].chapterIndex;
    const nextChapterIdx = RING_PICTURES[indices[1]].chapterIndex;
    const tint0 = (RING_CHAPTERS[curChapterIdx] || RING_CHAPTERS[0]).atmosphereTint;
    const tint1 = (RING_CHAPTERS[nextChapterIdx] || RING_CHAPTERS[0]).atmosphereTint;
    const blendTint = [
      tint0[0] + (tint1[0] - tint0[0]) * f,
      tint0[1] + (tint1[1] - tint0[1]) * f,
      tint0[2] + (tint1[2] - tint0[2]) * f,
    ];
    gl.uniform3f(this.uniforms.uWorldTint, blendTint[0], blendTint[1], blendTint[2]);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private renderFallback2D(): void {
    const ctx = this.fallbackCtx2d;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = '#0d1420';
    ctx.fillRect(0, 0, w, h);

    const k = Math.floor(this.t);
    const f = this.t - k;
    const baseSide = Math.max(w, h) * Math.pow(2, f);

    for (let layer = 0; layer < 3; layer++) {
      const idx = wrapRingIndex(k + layer);
      const img = this.fallbackImages[idx];
      if (!img || !img.complete || img.naturalWidth === 0) continue;
      const side = baseSide / Math.pow(2, layer);
      ctx.drawImage(img, (w - side) * 0.5, (h - side) * 0.5, side, side);
    }
  }

  private publishState(force = false): void {
    if (!this.callbacks.onStateChange) return;
    const snap = this.getSnapshot();
    const roundedH = Math.round(snap.heightMeters * 10) / 10;
    if (
      force ||
      roundedH !== this.lastPublishedHeight ||
      snap.dominantIndex !== this.lastPublishedDominant ||
      snap.paused !== this.lastPublishedPaused ||
      snap.hasInteracted !== this.lastPublishedInteracted
    ) {
      this.lastPublishedHeight = roundedH;
      this.lastPublishedDominant = snap.dominantIndex;
      this.lastPublishedPaused = snap.paused;
      this.lastPublishedInteracted = snap.hasInteracted;
      this.callbacks.onStateChange(snap);
    }
  }

  private tick = (nowMs: number): void => {
    if (this.disposed) return;

    const rawDtMs = Math.max(1, Math.min(100, nowMs - this.lastRafMs));
    this.lastRafMs = nowMs;
    this.avgFrameMs = this.avgFrameMs * 0.92 + rawDtMs * 0.08;
    const dt = rawDtMs * 0.001;

    // Velocity & calm drift physics
    if (this.ready && !this.paused) {
      const targetDrift = this.reducedMotion ? 0 : 0.024 * this.driftDirection;
      const fasterThanDrift = Math.abs(this.speed) > Math.abs(targetDrift);
      const rate = fasterThanDrift ? 1.65 : 0.85;
      this.speed += (targetDrift - this.speed) * (1 - Math.exp(-rate * dt));
      this.speed = Math.max(-4.8, Math.min(4.8, this.speed));
      this.t += this.speed * dt;
    }

    if (this.gl) {
      this.scheduleStreaming();
      this.stepStripUploads();
      this.renderWebGL(nowMs);
    } else {
      this.renderFallback2D();
    }

    this.publishState(false);
    this.rafId = requestAnimationFrame(this.tick);
  };
}
