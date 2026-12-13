type Pen = CanvasRenderingContext2D;
const circle = (pen: Pen, x: number, y: number, radius: number, color: string) => {
  pen.fillStyle = color;
  pen.beginPath();
  pen.arc(x, y, radius, 0, Math.PI * 2);
  pen.fill();
};

function surface(canvas: HTMLCanvasElement, width: number, height: number) {
  const scale = Math.min(1.8, window.devicePixelRatio);
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";
  const pen = canvas.getContext("2d");
  pen?.scale(scale, scale);
  return pen;
}

// Sample the rendered typeface once. The accessible text itself never fades.
function letters(word: HTMLElement, random: () => number, count: number) {
  const w = word.offsetWidth, h = word.offsetHeight;
  const mask = document.createElement("canvas");
  mask.width = w + 26;
  mask.height = h + 36;
  const pen = mask.getContext("2d");
  if (!pen) return [];
  const style = getComputedStyle(word);
  pen.font = "italic " + style.fontSize + " " + style.fontFamily;
  pen.letterSpacing = style.letterSpacing;
  pen.textBaseline = "middle";
  pen.fillText(word.textContent ?? "", 13, h / 2 + 17);
  const pixels = pen.getImageData(0, 0, mask.width, mask.height).data;
  const particles = [];
  for (let i = 0; i < 9000 && particles.length < count; i++) {
    const x = Math.floor(random() * mask.width);
    const y = Math.floor(random() * mask.height);
    if (pixels[(y * mask.width + x) * 4 + 3] < 100) continue;
    particles.push({
      x: x - 13 + w * .34, y: y - 18 + h * 1.58,
      radius: random() * .8 + .34,
      delay: .62 + 1.35 * x / w + random() * .52,
      life: 1.25 + 1.68 * random(),
      dx: (random() - .31) * w * .24, dy: h * (.48 + random() * 1.22),
      phase: random() * Math.PI * 2,
    });
  }
  return particles;
}

function background(pen: Pen, width: number, height: number) {
  // Keep the sky identical across renders and motion preferences.
  let seed = 628421;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const small = width < 680;
  const stars = Array.from({ length: small ? 110 : 285 }, () => {
    const x = random() * width, y = random() * height;
    return {
      x, y, radius: random() ** 3 * 1.3 + .24, phase: random() * 2 * Math.PI,
      fade: Math.abs(2 * x / width - 1) ** .74 * Math.sin(Math.PI * y / height),
    };
  });
  const length = width * (small ? .38 : .35);
  const strands = Array.from({ length: 32 }, (_, i) => {
    const f = i / 31, offset = f - .5;
    const alpha = .036 + .085 * (1 - Math.abs(offset) * 2) ** 4;
    const ink = pen.createLinearGradient(0, 0, length, 0);
    ink.addColorStop(0, `rgba(232,231,226,${alpha})`);
    ink.addColorStop(.42, `rgba(239,233,218,${alpha * .55})`);
    ink.addColorStop(1, "rgba(235,232,226,0)");
    return { f, offset, ink };
  });

  return (phase: number) => {
    pen.clearRect(0, 0, width, height);
    for (const star of stars) {
      const alpha = (.23 + .16 * Math.sin(star.phase + 2 * phase)) * star.fade;
      circle(pen, star.x, star.y + 3 * Math.cos(phase + star.phase), star.radius, `rgba(254,246,233,${alpha})`);
    }
    for (const right of [false, true]) {
      pen.save();
      if (right) {
        pen.translate(width, 0);
        pen.scale(-1, 1);
      }
      pen.lineWidth = .8;
      for (const { f, offset, ink } of strands) {
        const y0 = (right ? .37 : .59) + offset * .18 + .04 * Math.sin(phase + (right ? 2.3 : 0) + f * 3);
        const y1 = (right ? .65 : .24) + offset * .07 + .05 * Math.cos(phase + f * 4);
        const y2 = (right ? .54 : .53) - offset * .24 + .03 * Math.cos(phase + f * 5);
        const y3 = (right ? .37 : .54) + offset * .19;
        pen.strokeStyle = ink;
        pen.beginPath();
        pen.moveTo(0, height * y0);
        pen.bezierCurveTo(length * .32, height * y1, length * .5, height * y2, length, height * y3);
        pen.stroke();
      }
      pen.restore();
    }
  };
}

export function paintVapor(hero: HTMLElement, ribbons: HTMLCanvasElement, word: HTMLElement, dust: HTMLCanvasElement) {
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  let frame = 0, timer = 0, disposed = false;
  let start: number | undefined;

  function render() {
    if (disposed) return;
    cancelAnimationFrame(frame);
    const width = document.documentElement.clientWidth;
    const w = word.offsetWidth, h = word.offsetHeight;
    const sky = surface(ribbons, width, hero.offsetHeight);
    const pen = surface(dust, w * 1.8, h * 3.2);
    if (!sky || !pen || !w || !h) return;
    const drawSky = background(sky, width, hero.offsetHeight);
    // Preserve the timeline across resizes. Reduced motion only needs the still background.
    const now = performance.now();
    if (!motion.matches) start = now - 6000;
    const origin = start ??= now;
    if (now - origin >= 6000) return drawSky(0);

    let seed = 628421;
    const particles = letters(word, () => (seed = seed * 16807 % 2147483647) / 2147483647, width < 680 ? 132 : 340);
    const draw = (time: number) => {
      const elapsed = Math.min(6, (time - origin) / 1000);
      const t = elapsed / 6;
      drawSky(2 * Math.PI * t * t * (3 - 2 * t));
      pen.clearRect(0, 0, w * 2, h * 4);
      for (const particle of particles) {
        const q = (elapsed - particle.delay) / particle.life;
        if (q <= 0 || q >= 1) continue;
        const x = particle.x + particle.dx * q + Math.sin(6 * q + particle.phase) * q * w * .045;
        const y = particle.y - particle.dy * q + Math.sin(7 * q + particle.phase) * q * h * .13;
        const alpha = Math.sin(Math.PI * q) ** 1.5 * .89;
        circle(pen, x, y, particle.radius * (1 - q * .47), `rgba(255,239,218,${alpha})`);
      }
      if (elapsed < 6) frame = requestAnimationFrame(draw);
    };
    draw(now);
  }

  function resize() {
    clearTimeout(timer);
    timer = window.setTimeout(render, 100);
  }

  document.fonts.ready.then(render);
  motion.addEventListener("change", render);
  window.addEventListener("resize", resize);
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    motion.removeEventListener("change", render);
    window.removeEventListener("resize", resize);
  };
}
