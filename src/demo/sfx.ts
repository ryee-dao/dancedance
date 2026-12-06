/**
 * Sound effects demo (dev tool, /sfx-demo.html): a button for each camera
 * scoring sound, played by the app's own engine (ui/camera/sfx.ts), and a
 * short made-up run (a combo building to x5, a gold beat, a drop, a combo
 * lost) to hear them in the order a song would play them.
 */

import { DROP_RISE, sfx } from '../ui/camera/sfx';

const style = document.createElement('style');
style.textContent = `
  body { margin: 0; min-height: 100vh; background: #12101c; color: #f3f0ff; font: 16px/1.5 system-ui, sans-serif; display: grid; place-items: center; }
  main { width: min(680px, 92vw); padding: 32px 0; }
  h1 { margin: 0 0 4px; font-size: 28px; }
  p { margin: 0 0 20px; color: #b9b3d6; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; margin-bottom: 20px; }
  button { font: inherit; text-align: left; color: inherit; background: #1f1b30; border: 2px solid #37305a; border-radius: 14px; padding: 14px 16px; cursor: pointer; }
  button:hover, button:focus-visible { border-color: #4be3c0; outline: none; }
  button b { display: block; font-size: 17px; }
  button span { color: #b9b3d6; font-size: 13px; }
  button.gold { border-color: #ffd84a; }
  button.run { background: #4be3c0; color: #12101c; border-color: #4be3c0; font-weight: 700; text-align: center; width: 100%; }
  #pop { height: 64px; display: grid; place-items: center; font-size: 34px; font-weight: 800; }
  #pop.go { animation: pop 0.9s ease-out forwards; }
  @keyframes pop { 0% { transform: scale(0.6); opacity: 0; } 15% { transform: scale(1.15); opacity: 1; } 70% { opacity: 1; } 100% { transform: scale(1); opacity: 0; } }
  body.boom { animation: boom 0.7s ease-out; }
  @keyframes boom { 0% { background: #4a3a8a; } 100% { background: #12101c; } }
`;
document.head.append(style);

const pop = document.createElement('div');
pop.id = 'pop';

function show(text: string, color: string, boom = false): void {
  pop.textContent = text;
  pop.style.color = color;
  pop.classList.remove('go');
  document.body.classList.remove('boom');
  void pop.offsetWidth; // restart the animations
  pop.classList.add('go');
  if (boom) document.body.classList.add('boom');
}

/** Run `play` now, or a moment later when this click is what first lets the page make sound. */
function whenAwake(play: () => void): void {
  if (sfx.wake()) play();
  else setTimeout(play, 200);
}

/** The drop as in a song: the whoosh in, the boom, then two bars of the beat made bigger (here at 128 BPM). */
function dropWithBeats(): void {
  const at = DROP_RISE + 0.05, beat = 60 / 128;
  sfx.drop(at);
  for (let i = 1; i <= 16; i++) sfx.kick(at + i * beat, 1 - (0.75 * i) / 17);
  setTimeout(() => show('DROP', '#b79bff', true), at * 1000);
}

interface Sound {
  name: string;
  when: string;
  gold?: boolean;
  play(): void;
}

const SOUNDS: Sound[] = [
  { name: 'Drop', when: 'Whoosh, boom, then the beat made bigger', play: dropWithBeats },
  { name: 'Combo x2', when: '4 hits in a row', play: () => (sfx.step(2), show('x2', '#4be3c0')) },
  { name: 'Combo x3', when: '8 in a row', play: () => (sfx.step(3), show('x3', '#4be3c0')) },
  { name: 'Combo x4', when: '12 in a row', play: () => (sfx.step(4), show('x4', '#4be3c0')) },
  { name: 'Combo x5', when: '16 in a row: the top on Chill (and Cardio outside gold)', play: () => (sfx.step(5), show('x5', '#4be3c0')) },
  { name: 'Combo x6', when: "20 in a row: Sweaty's top outside gold", play: () => (sfx.step(6), show('x6', '#ffc93c')) },
  { name: 'Combo x8', when: "28 in a row in gold: Cardio's gold top", play: () => (sfx.step(8), show('x8', '#ffc93c')) },
  { name: 'Combo x10', when: "36 in a row in gold: Sweaty's gold top", play: () => (sfx.step(10), show('x10', '#ffc93c')) },
  { name: 'Gold beat hit', when: 'Good or better on a gold beat', gold: true, play: () => (sfx.gold(), show('GOLD Perfect +400', '#ffd84a')) },
  { name: 'Combo lost', when: 'A miss ends a multiplier', play: () => (sfx.lost(), show('Miss', '#ff5c8a')) },
];

/** A made-up run: [seconds from the start, what happens]. */
const RUN: [number, () => void][] = [
  [0.0, SOUNDS[1].play],
  [1.6, SOUNDS[2].play],
  [3.2, SOUNDS[3].play],
  [4.8, SOUNDS[4].play],
  [6.4, SOUNDS[0].play],
  [8.8, SOUNDS[5].play],
  [17.5, SOUNDS[6].play],
];
let timers: ReturnType<typeof setTimeout>[] = [];

const main = document.createElement('main');
const h1 = document.createElement('h1');
h1.textContent = 'Camera scoring sounds';
const intro = document.createElement('p');
intro.textContent = 'Each button plays one sound, exactly as the game makes it. Turn your volume up a little: they are mixed to sit over a song.';
const grid = document.createElement('div');
grid.className = 'grid';
for (const s of SOUNDS) {
  const b = document.createElement('button');
  b.type = 'button';
  if (s.gold) b.className = 'gold';
  const name = document.createElement('b');
  name.textContent = s.name;
  const when = document.createElement('span');
  when.textContent = s.when;
  b.append(name, when);
  b.addEventListener('click', () => whenAwake(s.play));
  grid.append(b);
}
const run = document.createElement('button');
run.type = 'button';
run.className = 'run';
run.textContent = 'Play a run: combo to x5, drop, gold beat, combo lost';
run.addEventListener('click', () => {
  for (const t of timers) clearTimeout(t);
  whenAwake(() => {
    timers = RUN.map(([at, play]) => setTimeout(play, at * 1000));
  });
});
main.append(h1, intro, pop, grid, run);
document.body.append(main);
