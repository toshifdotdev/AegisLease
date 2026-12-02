"use client";

import React, { useEffect, useRef, useState } from "react";

const VERTEX_SHADER_SRC = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

/**
 * GPU GLSL Fragment Shader: Anchored Overhead Brushed-Titanium Light Curtain
 * + Smooth Cursor Spotlight Illumination (zero screen sway, zero ripple rings).
 */
const FRAGMENT_SHADER_SRC = `
precision mediump float;

uniform vec2 u_resolution;
uniform float u_time;
uniform vec2 u_pointer;
uniform float u_pointer_active;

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
  vec2 st = vec2(uv.x, 1.0 - uv.y);
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);

  vec2 centered = vec2((st.x - 0.5) * aspect, st.y);
  vec2 ptr = vec2((u_pointer.x - 0.5) * aspect, u_pointer.y);

  // Anchored, calm ambient light curtain (does not shift or sway with mouse)
  float t = u_time * 0.08;
  float warp = fbm(vec2(centered.x * 2.2 + t * 0.25, st.y * 1.4 - t * 0.2));
  float curtain = fbm(vec2(centered.x * 4.8 - warp * 1.05, st.y * 0.9 - t * 0.16));

  float coneSpread = 0.25 + st.y * 0.92;
  float axial = exp(-pow(centered.x / coneSpread, 2.0) * 2.1);
  float verticalFalloff = pow(clamp(1.0 - st.y * 1.05, 0.0, 1.0), 1.8);
  float shafts = smoothstep(0.30, 0.86, curtain) * axial * verticalFalloff;

  // Clean soft spotlight glow around cursor (no concentric ripples)
  float distToPtr = length(centered - ptr);
  float cursorGlow = exp(-distToPtr * 4.6) * 0.13 * u_pointer_active;

  vec3 platinum = vec3(0.97, 0.97, 0.99);
  vec3 warmSilver = vec3(0.86, 0.85, 0.83);
  float luma = axial * verticalFalloff * 0.13 + shafts * 0.115 + cursorGlow;

  vec3 col = mix(warmSilver, platinum, clamp(curtain * 1.2, 0.0, 1.0)) * luma;
  float grain = (hash(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) * (1.4 / 255.0);
  col = max(col + grain, 0.0);

  gl_FragColor = vec4(col, clamp(luma * 2.4, 0.0, 0.96));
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
 * Ambient GPU GLSL Volumetric Light Curtain + Soft Cursor Torch
 */
export function NoirBeamCanvas({ className = "" }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const pointer = {
      x: 0.5,
      y: 0.24,
      targetX: 0.5,
      targetY: 0.24,
      active: 0.0,
      targetActive: 0.0,
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      if (nx >= 0.0 && nx <= 1.0 && ny >= 0.0 && ny <= 1.0) {
        pointer.targetX = nx;
        pointer.targetY = ny;
        pointer.targetActive = 1.0;
      } else {
        pointer.targetActive = 0.0;
      }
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
          const ptrActLoc = gl.getUniformLocation(program, "u_pointer_active");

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
            pointer.x += (pointer.targetX - pointer.x) * 0.14;
            pointer.y += (pointer.targetY - pointer.y) * 0.14;
            pointer.active += (pointer.targetActive - pointer.active) * 0.08;

            gl.useProgram(program);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

            gl.uniform2f(resLoc, canvas.width, canvas.height);
            gl.uniform1f(timeLoc, (now - start) * 0.001);
            gl.uniform2f(ptrLoc, pointer.x, pointer.y);
            gl.uniform1f(ptrActLoc, pointer.active);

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

    return () => {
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
 * Rock-Steady Architectural Spotlight Torch & Fixed Fiducial Grid.
 * - Zero background sway, zero grid warping, and zero cursor ripples.
 * - Moving the cursor acts strictly as a precision spotlight over a completely
 *   stationary 56px machined coordinate grid (`+` crosshairs & fine hairlines).
 */
export function InteractiveHeroField() {
  const overlayRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId = 0;
    let width = 1;
    let height = 1;
    let dpr = 1;

    const syncSize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, canvas.offsetWidth);
      height = Math.max(1, canvas.offsetHeight);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncSize();
    window.addEventListener("resize", syncSize);

    const mouse = {
      x: width * 0.5,
      y: height * 0.34,
      tx: width * 0.5,
      ty: height * 0.34,
      inside: false,
      strength: 0,
    };

    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x >= 0 && x <= rect.width && y >= 0 && y <= rect.height) {
        mouse.tx = x;
        mouse.ty = y;
        mouse.inside = true;
      } else {
        mouse.inside = false;
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });

    const GRID = 56;
    const TORCH_RADIUS = 270;

    const render = () => {
      mouse.x += (mouse.tx - mouse.x) * 0.16;
      mouse.y += (mouse.ty - mouse.y) * 0.16;
      mouse.strength += ((mouse.inside ? 1 : 0) - mouse.strength) * 0.09;

      ctx.clearRect(0, 0, width, height);

      if (mouse.strength > 0.008) {
        // 1. Subtle radial spotlight reveal over the stationary grid
        const halo = ctx.createRadialGradient(
          mouse.x,
          mouse.y,
          0,
          mouse.x,
          mouse.y,
          TORCH_RADIUS
        );
        halo.addColorStop(0, `rgba(255, 255, 255, ${0.065 * mouse.strength})`);
        halo.addColorStop(0.45, `rgba(255, 255, 255, ${0.022 * mouse.strength})`);
        halo.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, width, height);

        const startCol = Math.max(
          0,
          Math.floor((mouse.x - TORCH_RADIUS) / GRID)
        );
        const endCol = Math.min(
          Math.ceil(width / GRID),
          Math.ceil((mouse.x + TORCH_RADIUS) / GRID)
        );
        const startRow = Math.max(
          0,
          Math.floor((mouse.y - TORCH_RADIUS) / GRID)
        );
        const endRow = Math.min(
          Math.ceil(height / GRID),
          Math.ceil((mouse.y + TORCH_RADIUS) / GRID)
        );

        ctx.lineWidth = 1;

        // 2. Stationary illuminated grid hairlines inside spotlight radius
        for (let c = startCol; c <= endCol; c++) {
          const gx = c * GRID;
          const colDist = Math.abs(gx - mouse.x);
          if (colDist < TORCH_RADIUS) {
            const colFactor = 1 - colDist / TORCH_RADIUS;
            const segGrad = ctx.createLinearGradient(
              gx,
              mouse.y - TORCH_RADIUS,
              gx,
              mouse.y + TORCH_RADIUS
            );
            const peak = colFactor * colFactor * 0.085 * mouse.strength;
            segGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
            segGrad.addColorStop(0.5, `rgba(255, 255, 255, ${peak})`);
            segGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
            ctx.strokeStyle = segGrad;
            ctx.beginPath();
            ctx.moveTo(gx, Math.max(0, mouse.y - TORCH_RADIUS));
            ctx.lineTo(gx, Math.min(height, mouse.y + TORCH_RADIUS));
            ctx.stroke();
          }
        }

        for (let r = startRow; r <= endRow; r++) {
          const gy = r * GRID;
          const rowDist = Math.abs(gy - mouse.y);
          if (rowDist < TORCH_RADIUS) {
            const rowFactor = 1 - rowDist / TORCH_RADIUS;
            const segGrad = ctx.createLinearGradient(
              mouse.x - TORCH_RADIUS,
              gy,
              mouse.x + TORCH_RADIUS,
              gy
            );
            const peak = rowFactor * rowFactor * 0.085 * mouse.strength;
            segGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
            segGrad.addColorStop(0.5, `rgba(255, 255, 255, ${peak})`);
            segGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
            ctx.strokeStyle = segGrad;
            ctx.beginPath();
            ctx.moveTo(Math.max(0, mouse.x - TORCH_RADIUS), gy);
            ctx.lineTo(Math.min(width, mouse.x + TORCH_RADIUS), gy);
            ctx.stroke();
          }
        }

        // 3. Stationary precision `+` fiducial markers at exact intersections
        for (let c = startCol; c <= endCol; c++) {
          for (let r = startRow; r <= endRow; r++) {
            const gx = c * GRID;
            const gy = r * GRID;
            const dist = Math.hypot(gx - mouse.x, gy - mouse.y);
            if (dist < TORCH_RADIUS) {
              const falloff = Math.pow(1 - dist / TORCH_RADIUS, 1.85);
              const alpha = falloff * 0.42 * mouse.strength;
              ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
              ctx.beginPath();
              ctx.moveTo(gx - 3.5, gy);
              ctx.lineTo(gx + 3.5, gy);
              ctx.moveTo(gx, gy - 3.5);
              ctx.lineTo(gx, gy + 3.5);
              ctx.stroke();
            }
          }
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", syncSize);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <NoirBeamCanvas />
      <canvas ref={overlayRef} className="absolute inset-0 h-full w-full" />
    </div>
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
