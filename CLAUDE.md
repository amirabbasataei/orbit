# Project: ArvanCloud Game-Building Competition

## Competition
- Organizer: ArvanCloud (Iranian cloud provider). Announced in their channel.
- Task: build a small **web-based game** (AI or any tool allowed), deploy it on **ArvanCloud Edge Computing / Edge Processing** ("پردازش لبه‌ی آروان"), and register it through the competition form.
- **Deadline: 13 Azar (Persian calendar)** — extended from the original 9 Azar. Build and submit by then.
- Prizes (three): gaming laptop, PlayStation 5, and 50,000,000 Toman ArvanCloud gift credit.
- Details: https://r1c.ir/2edmm
- Original announcement (Persian): see `info.txt`.

## Goal for the new session
1. Visit the competition site/link above and review the games already published there.
2. Design an **engaging, creative game that is NOT similar to the existing entries**.
3. Build it as a small web game (single-page HTML/JS preferred, no heavy build step), polished and fun within seconds of opening.
4. Make it deployable on ArvanCloud Edge (static/edge-friendly, no server dependencies unless needed).

## Existing work in this folder
- `orbit.html` — "Orbit Hopper": one-tap canvas game (hop between planets). Already tuned: gradual orbit speed ramp, fixed-timestep loop, fly speed `SPEED_FLY`.
- `index.html` — another earlier prototype.
- Avoid making the new game too similar to these either; they are references for code style and quality bar.

## Conventions / preferences
- User communicates in Persian; reply in Persian. Code and this file in English.
- Game UI should support Persian (RTL) text, ideally with an EN/FA toggle like `orbit.html`.
- Mobile-friendly: pointer/touch input, `touch-action:none`, responsive canvas.
- Performance matters: avoid per-frame `shadowBlur` on many objects; use a fixed-timestep loop so gameplay speed doesn't depend on FPS.
- Input must feel instant (act on `pointerdown`, no delays); onboarding must be easy at the start with difficulty ramping gradually.
