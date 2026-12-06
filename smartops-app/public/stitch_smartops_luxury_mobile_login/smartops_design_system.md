---
name: "SmartOps — Editorial Fintech Glass"
description: "An editorial fintech-luxury design system for hospitality operations, combining deep near-black surfaces, soft violet-indigo ambient depth, frosted glassmorphic cards, and crisp geometric sans-serif typography with full RTL Arabic support."
---

## Overview

SmartOps is a calm, high-craft operations management platform for restaurants and cafes. Its aesthetic blends editorial fintech luxury with dark frosted glassmorphism—replacing noisy POS dashboards with quiet architectural depth, razor-thin translucent borders, and effortless bilingual (EN / AR) clarity.

- **Brand Personality:** Calm, precise, trustworthy, and quietly luxurious.
- **Target Audience:** Hospitality floor staff (waiters, baristas, chefs, supervisors, branch managers) clocking in rapidly via mobile & PIN, alongside restaurant owners managing multi-branch HQ operations.
- **Design Style:** Dark-first Glassmorphism paired with Swiss-editorial minimalism—generous whitespace, tabular numeric precision, and deliberate typographic hierarchy.

## Colors

The palette is anchored by a deep near-black canvas (`#08070B`) and a subtle violet-indigo ambient glow (`#2E135C`), paired with luminous lavender-white primary accents in dark mode and deep royal indigo in light mode. Frosted glass cards use translucent surface fills with razor-thin 1px borders in soft white/violet tint (`outline-variant`).

- **Deep Obsidian (`#08070B`):** The primary dark canvas, avoiding pure `#000000` halation while preserving infinite depth.
- **Violet Indigo (`#2E135C`):** Used for the subtle upper-corner ambient glow and primary containers.
- **Luminous Lavender (`#D3BBFF`):** High-contrast primary interactive accent in dark mode.

```yaml
colors:
  obsidian-canvas: "#08070B"
  ambient-violet: "#2E135C"
  success: "#34D399"
  on-success: "#062E22"
  light:
    primary: "#17003C"
    on-primary: "#FFFFFF"
    primary-container: "#2E135C"
    on-primary-container: "#EBDDFF"
    secondary: "#645978"
    on-secondary: "#FFFFFF"
    secondary-container: "#E8D9FE"
    on-secondary-container: "#201731"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#FAF8FC"
    on-background: "#1D1B20"
    surface: "#FAF8FC"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F4F0F9"
    surface-container: "#EDE7F3"
    surface-container-high: "#E5DFEC"
    on-surface: "#1D1B20"
    on-surface-variant: "#494550"
    outline: "#7A7581"
    outline-variant: "#CBC4D1"
  dark:
    primary: "#D3BBFF"
    on-primary: "#240653"
    primary-container: "#2E135C"
    on-primary-container: "#EBDDFF"
    secondary: "#CEC0E4"
    on-secondary: "#201731"
    secondary-container: "#4E4462"
    on-secondary-container: "#EBDDFF"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#08070B"
    on-background: "#F3EFF8"
    surface: "#08070B"
    surface-container-lowest: "#0D0B12"
    surface-container-low: "#14111B"
    surface-container: "#1B1724"
    surface-container-high: "#252030"
    on-surface: "#F3EFF8"
    on-surface-variant: "#CBC4D1"
    outline: "#958E9B"
    outline-variant: "#3A3447"
```

## Typography

SmartOps uses **Wix Madefor Display** for calm, geometric display headings and **Instrument Sans** for crisp UI labels, inputs, and body copy, paired with **Spline Sans Mono** for tabular PINs, phone numbers, and operational codes. When switched to Arabic (`dir="rtl"`), layouts mirror cleanly and pair with **IBM Plex Sans Arabic** for seamless geometric harmony.

```yaml
typography:
  display-lg:
    fontFamily: "Wix Madefor Display"
    fontSize: 40px
    fontWeight: 600
    lineHeight: 46px
    letterSpacing: -0.75px
  display-lg-mobile:
    fontFamily: "Wix Madefor Display"
    fontSize: 30px
    fontWeight: 600
    lineHeight: 36px
    letterSpacing: -0.5px
  headline-md:
    fontFamily: "Wix Madefor Display"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: -0.25px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.3px
  mono-lg:
    fontFamily: "Spline Sans Mono"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  mono-md:
    fontFamily: "Spline Sans Mono"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
```

## Layout & Spacing

Mobile-first single-column layout (`390px` target viewport) built on a strict `4px` / `8px` spatial grid. Generous outer page margins (`24px`) and open vertical breathing room isolate the central frosted glass card, ensuring zero visual clutter and effortless one-handed thumb reach for primary actions.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 40px
  page-margin: 24px
```

## Elevation & Depth

Hierarchy relies on **dark frosted glassmorphism** and **tonal layering** rather than heavy drop shadows:
- Primary cards sit on translucent dark glass (`bg-dark-surface-container-low/75 backdrop-blur-xl` in dark mode, `bg-light-surface-container-lowest/85 backdrop-blur-xl` in light mode) with a razor-thin `1px` border (`border-dark-outline-variant/50` or `border-white/10`).
- A single subtle radial ambient glow (`#2E135C`) sits in the upper corner behind the glass layer to give quiet depth without distracting from form inputs.

## Shapes

Refined, architectural radii create a cohesive luxury feel—outer glass containers use generous `24px` (`xl`) corners, while nested segmented controls, inputs, PIN boxes, and primary buttons step down cleanly to `16px` (`lg`) and `12px` (`md`), with pill toggles using `full`.

```yaml
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp, immediate, and restrained. Tab switches, PIN digit focus rings, and theme/language toggles respond within `150ms` using `cubic-bezier(0.2, 0, 0, 1)`. Nothing loops or pulses decoratively.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Calm, direct, and operational—never salesy or chatty.
- **Capitalisation:** Title case for headings and primary buttons (`Welcome Back`, `Continue & Clock In`), sentence case for helper subtitles and links.
- **Bilingual RTL Parity:** Every primary heading, button, and toggle supports clean English (LTR) and Arabic (RTL) switching without layout shift or clipped labels.
- **Numbers:** Mobile numbers and 4-digit PINs always use `tabular-nums` (`dir="ltr"` for phone/PIN digit order even inside RTL mode).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
