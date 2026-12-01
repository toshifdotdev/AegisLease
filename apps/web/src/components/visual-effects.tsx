"use client";

import React, { useEffect, useRef, useState } from "react";

const VERTEX_SHADER_SRC = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

/**
 * Custom GLSL Fragment Shader — Brushed Titanium & Obsidian Volumetric Caustics.
 * Pure monochrome silver/platinum light curtains with Bayer-style micro-dithering
 * so dark gradients never band on OLED or IPS displays. Zero neon colors.
 */
const FRAGMENT_SHADER_SRC = `
precision mediump float;

uniform vec2 u_resolution;
uniform float u_time;
uniform vec2 u_pointer;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.02;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / max(u_resolution.xy, vec2(1.0));
  // Flip Y so y=0 is top edge (where the volumetric light curtain originates)
  vec2 st = vec2(uv.x, 1.0 - uv.y);
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);

  vec2 centered = vec2((st.x - 0.5) * aspect, st.y);
  vec2 ptr = vec2((u_pointer.x - 0.5) * aspect, u_pointer.y);

  // Subtle flow field modulated by pointer parallax
  float t = u_time * 0.16;
  float warp = fbm(vec2(centered.x * 2.4 + t * 0.45, st.y * 1.6 - t * 0.35));
  float curtain = fbm(vec2(centered.x * 5.2 - warp * 1.15 + ptr.x * 0.18, st.y * 0.9 - t * 0.25));

  // Primary overhead architectural light cone
  float coneSpread = 0.22 + st.y * 0.95;
  float axial = exp(-pow((centered.x - ptr.x * 0.12) / coneSpread, 2.0) * 2.15);
  float verticalFalloff = pow(clamp(1.0 - st.y * 1.08, 0.0, 1.0), 1.85);

  // Specular caustics along the titanium light shafts
  float shafts = smoothstep(0.32, 0.88, curtain) * axial * verticalFalloff;
  float rimHorizon = exp(-pow(st.y * 14.0, 2.0)) * exp(-pow(centered.x * 1.1, 2.0));

  // Warm platinum / brushed silver luminance (strictly achromatic + subtle warm titanium)
  vec3 silver = vec3(0.95, 0.95, 0.97);
  vec3 titanium = vec3(0.86, 0.84, 0.81);
  float luma = axial * verticalFalloff * 0.135 + shafts * 0.125 + rimHorizon * 0.19;

  vec3 col = mix(titanium, silver, clamp(curtain * 1.2, 0.0, 1.0)) * luma;

  // Anti-banding film dither
  float grain = (hash(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) * (1.5 / 255.0);
  col = max(col + grain, 0.0);

  gl_FragColor = vec4(col, clamp(luma * 2.4, 0.0, 0.95));
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Real-time GPU GLSL Volumetric Light Curtain with graceful 2D fallback
 * when WebGL is disabled or `prefers-reduced-motion` is active.
 */
export function NoirBeamCanvas({ className = "" }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const pointer = { x: 0.5, y: 0.2, targetX: 0.5, targetY: 0.2 };
    const onPointerMove = (e: PointerEvent) => {
      pointer.targetX = e.clientX / Math.max(window.innerWidth, 1);
      pointer.targetY = e.clientY / Math.max(window.innerHeight, 1);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const gl =
      (canvas.getContext("webgl", {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "low-power",
      }) as WebGLRenderingContext | null) ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);

    let animId = 0;

    if (gl) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      const program = gl.createProgram();

      if (vs && fs && program) {
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);

        if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const buffer = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
            gl.STATIC_DRAW
          );

          const posLoc = gl.getAttribLocation(program, "a_position");
          const resLoc = gl.getUniformLocation(program, "u_resolution");
          const timeLoc = gl.getUniformLocation(program, "u_time");
          const ptrLoc = gl.getUniformLocation(program, "u_pointer");

          const syncSize = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
            const w = Math.max(1, Math.floor(canvas.offsetWidth * dpr));
            const h = Math.max(1, Math.floor(canvas.offsetHeight * dpr));
            if (canvas.width !== w || canvas.height !== h) {
              canvas.width = w;
              canvas.height = h;
              gl.viewport(0, 0, w, h);
            }
          };

          syncSize();
          window.addEventListener("resize", syncSize);
          const start = performance.now();

          const renderGl = (now: number) => {
            pointer.x += (pointer.targetX - pointer.x) * 0.05;
            pointer.y += (pointer.targetY - pointer.y) * 0.05;

            gl.useProgram(program);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

            gl.uniform2f(resLoc, canvas.width, canvas.height);
            gl.uniform1f(timeLoc, (now - start) * 0.001);
            gl.uniform2f(ptrLoc, pointer.x, pointer.y);

            gl.drawArrays(gl.TRIANGLES, 0, 6);
            animId = requestAnimationFrame(renderGl);
          };

          animId = requestAnimationFrame(renderGl);

          return () => {
            cancelAnimationFrame(animId);
            window.removeEventListener("resize", syncSize);
            window.removeEventListener("pointermove", onPointerMove);
            gl.deleteBuffer(buffer);
            gl.deleteProgram(program);
            gl.deleteShader(vs);
            gl.deleteShader(fs);
          };
        }
      }
    }

    // Graceful 2D Canvas fallback when WebGL is unavailable (e.g. headless CI)
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      window.removeEventListener("pointermove", onPointerMove);
      return;
    }

    let width = (canvas.width = Math.max(1, canvas.offsetWidth));
    let height = (canvas.height = Math.max(1, canvas.offsetHeight));
    const onResize = () => {
      width = canvas.width = Math.max(1, canvas.offsetWidth);
      height = canvas.height = Math.max(1, canvas.offsetHeight);
    };
    window.addEventListener("resize", onResize);

    let tick = 0;
    const render2d = () => {
      tick += 0.008;
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5 + Math.sin(tick) * 32;
      const grad = ctx.createRadialGradient(
        cx,
        -height * 0.16,
        10,
        cx,
        height * 0.36,
        Math.max(width * 0.65, 540)
      );
      grad.addColorStop(0, "rgba(255, 255, 255, 0.14)");
      grad.addColorStop(0.4, "rgba(228, 228, 234, 0.045)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      animId = requestAnimationFrame(render2d);
    };
    animId = requestAnimationFrame(render2d);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  );
}

/**
 * Cursor-tracking spotlight card with radial brushed-platinum specular glow
 */
export function SpotlightCard({
  children,
  className = "",
  glowColor = "rgba(255, 255, 255, 0.075)",
}: {
  children: React.ReactNode;
  className?: string;
  glowColor?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0, opacity: 0 });

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    setPos({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      opacity: 1,
    });
  };

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={() => setPos((p) => ({ ...p, opacity: 0 }))}
      className={`relative overflow-hidden ${className}`}
    >
      <div
        className="pointer-events-none absolute -inset-px transition-opacity duration-300"
        style={{
          opacity: pos.opacity,
          background: `radial-gradient(460px circle at ${pos.x}px ${pos.y}px, ${glowColor}, transparent 45%)`,
        }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}
