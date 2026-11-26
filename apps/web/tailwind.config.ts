import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        canvas: "var(--bg-canvas)",
        surface: "var(--bg-surface)",
        elevated: "var(--bg-elevated)",
        codebg: "var(--bg-code)",
        line: "var(--border-subtle)",
        lineStrong: "var(--border-strong)",
        ink: "var(--text-primary)",
        inkMuted: "var(--text-secondary)",
        inkFaint: "var(--text-muted)",
        accent: "var(--accent-primary)",
        accentHover: "var(--accent-hover)",
        accentFg: "var(--accent-fg)",
        accentSoft: "var(--accent-soft)",
      },
      borderRadius: {
        card: "var(--radius-card)",
        btn: "var(--radius-btn)",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
