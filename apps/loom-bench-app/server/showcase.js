'use strict';
// A realistic social feed for recordings: real photos and portraits (assets/showcase, downloaded once),
// believable people and posts. Deterministic, so every run shows the same feed.
const fs = require('fs');
const path = require('path');
const { rng } = require('./data');

const DIR = path.join(__dirname, 'assets/showcase');

const PEOPLE = [
  ['Maya Chen', 'mayachen', 'women', 1], ['Daniel Okafor', 'dokafor', 'men', 2], ['Sofia Rossi', 'sofiarossi', 'women', 3],
  ['Liam Becker', 'liambecker', 'men', 4], ['Aisha Khan', 'aishak', 'women', 5], ['Lucas Moreau', 'lmoreau', 'men', 6],
  ['Hana Sato', 'hanasato', 'women', 7], ['Omar Haddad', 'omarhaddad', 'men', 8], ['Emma Lindqvist', 'emmalind', 'women', 9],
  ['Mateo Alvarez', 'mateo.codes', 'men', 10], ['Priya Nair', 'priyanair', 'women', 11], ['Jonas Weber', 'jonasweber', 'men', 12],
  ['Chloe Martin', 'chloemartin', 'women', 13], ['Kwame Mensah', 'kwamemensah', 'men', 14], ['Ines Duarte', 'inesduarte', 'women', 15],
  ['Noah Fischer', 'noahfischer', 'men', 16], ['Leila Farah', 'leilafarah', 'women', 17], ['Ethan Brooks', 'ethanbrooks', 'men', 18],
  ['Yuki Tanaka', 'yukitanaka', 'women', 19], ['Ali Raza', 'aliraza', 'men', 20], ['Zoe Walker', 'zoewalker', 'women', 21],
  ['Marco Bianchi', 'marcobianchi', 'men', 22], ['Nora Hansen', 'norahansen', 'women', 23], ['Samuel Adeyemi', 'samadeyemi', 'men', 24],
];

const TEXTS = [
  'Golden hour on the coast tonight. Didn\'t edit this one at all.',
  'Finally shipped the new onboarding flow. Drop-off on step 2 went from 31% to 12% 🎉',
  'Morning run before the city wakes up. 8.2 km, legs are done.',
  'Hot take: most performance problems are just doing work nobody looks at.',
  'Made fresh pasta for the first time. It took three hours and it was worth every minute.',
  'Weekend hike. The last kilometer was straight up but that view 😮‍💨',
  'If your list drops frames on a mid-range Android phone, your users notice. Test on the cheap phone.',
  'Small coffee shop down the street just reopened. Same barista, same perfect flat white ☕',
  'Three years at this company today. Grateful for the team, still learning every week.',
  'Rainy Sunday, a good book and absolutely no plans.',
  'Our design review today was 40 minutes on one button. It\'s a very good button now.',
  'Sunrise from the train window somewhere between Milan and Zurich.',
  'Tip: profile in release builds. Debug numbers will lie to you every single time.',
  'Moved into the new place! The light in the living room is unreal.',
  'Farmers market haul: peaches, sourdough, way too many tomatoes 🍅',
  'Spent the day pairing with a junior dev and learned more than I taught.',
  'This lake was so still it looked like glass.',
  'Wrote 400 lines, deleted 600. Best day of the sprint.',
  'Street food night market in Bangkok. Mango sticky rice is a religion.',
  'Kids built a cardboard spaceship. I\'ve been told I\'m the ground crew.',
  'Deployed on a Friday. Everything is fine. Everything is fine.',
  'New desk setup finally done. Cable management took longer than the desk.',
  'First snow of the year in the mountains ❄️',
  'Reminder that "it works on my phone" is not a test plan.',
  'Found this tiny bookstore in Lisbon with a cat that runs the place.',
  'Our app\'s cold start is now under a second on a five-year-old phone. Took us two months.',
  'Late night city walk. Nobody around, just the lights.',
  'Grandma\'s recipe, my kitchen, same smell as 20 years ago.',
  'Conference talk slides are done. Now to practise saying them out loud 50 times.',
  'Sea kayaking at 6am. Saw two dolphins and forgot to take a photo of them.',
  'If you only fix one thing this week: measure before you optimise.',
  'Picnic in the park with the whole family. Somebody forgot the forks, as always.',
];

const COMMENTS = ['Wow', 'This is beautiful', 'Need to go there', 'So true', 'Congrats!', 'Where is this?', 'Saving this'];

let photos = null;
let avatars = null;
function assets() {
  if (photos == null) {
    photos = fs.readdirSync(path.join(DIR, 'photos')).filter(f => f.endsWith('.jpg')).sort();
    avatars = fs.readdirSync(path.join(DIR, 'avatars')).filter(f => f.endsWith('.jpg'));
  }
  return photos;
}

function jpegSize(file) {
  const b = fs.readFileSync(file);
  for (let i = 2; i < b.length; ) {
    const marker = b[i + 1];
    const len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return { width: 4, height: 3 };
}
const ratios = new Map();
function ratio(name) {
  if (!ratios.has(name)) {
    const s = jpegSize(path.join(DIR, 'photos', name));
    ratios.set(name, s.width / s.height);
  }
  return ratios.get(name);
}

function label(n) {
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n);
}

function post(id) {
  const list = assets();
  const r = rng('showcase', id);
  const [name, handle, set, face] = PEOPLE[id % PEOPLE.length];
  const roll = r();
  const count = roll < 0.22 ? 0 : roll < 0.8 ? 1 : 2;
  const images = Array.from({ length: count }, (_, i) => {
    const file = list[(id * 7 + i * 13) % list.length];
    return { id: `s${id}i${i}`, url: `/showcase/photos/${file}`, ratio: count === 1 ? Math.max(0.8, Math.min(ratio(file), 1.6)) : 1 };
  });
  const likes = Math.round(Math.pow(r(), 3) * 24000) + 3;
  const comments = Math.round(likes * (0.02 + r() * 0.05));
  const reposts = Math.round(likes * (0.05 + r() * 0.1));
  const minutes = 2 + id * 7 + r.int(0, 6);
  return {
    id: id + 1,
    author: { name, handle: `@${handle}`, avatar: `/showcase/avatars/${set}${face}.jpg`, verified: face % 3 === 0 },
    time: minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes / 1440)}d`,
    text: TEXTS[(id * 5) % TEXTS.length],
    images,
    likes,
    likesLabel: label(likes),
    comments,
    commentsLabel: label(comments),
    reposts,
    repostsLabel: label(reposts),
    topComment: r() < 0.35 ? `${PEOPLE[(id + 5) % PEOPLE.length][0].split(' ')[0]}: ${COMMENTS[id % COMMENTS.length]}` : null,
  };
}

function feed(cursor, limit) {
  const start = Number(cursor) || 0;
  const total = 600;
  const items = [];
  for (let i = start; i < Math.min(total, start + limit); i++) items.push(post(i));
  const next = start + limit;
  return { items, nextCursor: next < total ? String(next) : null };
}

function file(kind, name) {
  if (!/^[\w.-]+\.jpg$/.test(name) || (kind !== 'photos' && kind !== 'avatars')) return null;
  const full = path.join(DIR, kind, name);
  return fs.existsSync(full) ? full : null;
}

module.exports = { feed, file };
