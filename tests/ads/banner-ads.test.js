// Banner ads, the admin side (feature 1017): three fixed spots (National strip, Local top banner,
// In-list box), places counted from the ads, dates on the Sydney clock, one thing shown and one
// tap action per ad, and the OK / NOT OK file checks. Visitors see nothing yet (feature 1018).
import { jest } from '@jest/globals';
import cloudinary from '../../utils/cloudinary.js';
import { BannerAd } from '../../models/bannerAds/index.js';
import { sweepUnusedBannerFiles } from '../../services/bannerAds/unusedFiles.js';
import { createUser, createBannerBusiness, createBannerAd, adPicture, adDay } from '../helpers/factories.js';
import { api } from '../helpers/eventRequests.js';

afterEach(() => jest.restoreAllMocks());

const ADS = '/api/admin/bannerAds/ads';
const asAdmin = () => createUser({ role: 'admin' });

// What the ad form sends: a still picture on the Local top banner for Victoria, no tap action.
const adBody = (business, overrides = {}) => ({
  name: 'Diwali sweets',
  description: 'Fresh Diwali sweets, made daily',
  businessId: business.businessId,
  spot: 'LOCAL_TOP',
  states: ['VIC'],
  startDate: adDay(1),
  endDate: adDay(30),
  show: { kind: 'still', desktop: { picture: adPicture('desktop') }, phone: { picture: adPicture('phone') } },
  tap: { type: 'none' },
  ...overrides,
});
const video = (seconds = 5) => ({
  url: 'https://res.cloudinary.com/demo/video/upload/v1/tagtelugudev/banner-ads/clip.mp4',
  publicId: `tagtelugudev/banner-ads/clip-${Math.random().toString(36).slice(2)}`,
  resourceType: 'video',
  format: 'mp4',
  width: 1456,
  height: 180,
  bytes: 900000,
  duration: seconds,
});
const post = (admin, body) => api('post', ADS, admin).send(body);
const setStatus = (admin, adId, action) => api('patch', `${ADS}/${adId}/status`, admin).send({ action });

test('only an admin can reach the banner ad pages; the form is told the three spots and the current rules', async () => {
  const admin = await asAdmin();
  const member = await createUser();

  expect((await api('get', '/api/admin/bannerAds/config', member)).status).toBe(403);
  expect((await api('get', '/api/admin/bannerAds/config')).status).toBe(401);
  expect((await api('get', ADS, member)).status).toBe(403);
  expect((await api('get', '/api/admin/bannerAds/board', member)).status).toBe(403);

  const res = await api('get', '/api/admin/bannerAds/config', admin);
  expect(res.status).toBe(200);
  expect(res.body.spots.map((s) => s.id)).toEqual(['NATIONAL', 'LOCAL_TOP', 'IN_LIST']);
  expect(res.body.spots.map((s) => s.national)).toEqual([true, false, false]);
  expect(res.body.settings.secondsPerAd).toBe(5);
  expect(res.body.variants.desktop.recommended).toEqual({ width: 1456, height: 180 });
  expect(res.body.variants.box.recommended).toEqual({ width: 600, height: 500 });
  expect(res.body.states).toHaveLength(8);
  expect(res.body.timezone).toBe('Australia/Sydney');
});

test('a new ad is saved active; its dates run from the start of the first day to the end of the last day on the Sydney clock', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness({ name: 'Sri Krishna Sweets' });

  // 1 July is winter time (UTC+10), 31 December is summer time (UTC+11).
  const res = await post(admin, adBody(business, { startDate: '2031-07-01', endDate: '2031-12-31' }));
  expect(res.status).toBe(201);
  const { ad } = res.body;
  expect(ad.adId).toMatch(/^AD-/);
  expect(ad.status).toBe('active');
  expect(ad.label).toBe('upcoming');
  expect(ad.business.name).toBe('Sri Krishna Sweets');
  expect(ad.schedule.startAt).toBe('2031-06-30T14:00:00.000Z');
  expect(ad.schedule.endAt).toBe('2031-12-31T12:59:59.999Z');

  const read = await api('get', `${ADS}/${ad.adId}`, admin);
  expect(read.body.ad.states).toEqual(['VIC']);
  expect(read.body.ad.hasRun).toBe(false);
});

test('an ad reads as Upcoming, Running, Paused or Ended from its dates and status', async () => {
  const admin = await asAdmin();
  await createBannerAd({ name: 'Tomorrow', startDate: adDay(1), endDate: adDay(10), states: ['NSW'] });
  await createBannerAd({ name: 'Today', startDate: adDay(0), endDate: adDay(0), states: ['QLD'] });
  await createBannerAd({ name: 'Yesterday', startDate: adDay(-5), endDate: adDay(-1), states: ['WA'] });
  await createBannerAd({ name: 'On hold', status: 'paused', states: ['SA'] });

  const { ads } = (await api('get', ADS, admin)).body;
  const label = (name) => ads.find((a) => a.name === name).label;
  expect(label('Tomorrow')).toBe('upcoming');
  expect(label('Today')).toBe('running');
  expect(label('Yesterday')).toBe('ended');
  expect(label('On hold')).toBe('paused');

  const running = (await api('get', `${ADS}?label=running`, admin)).body.ads;
  expect(running.map((a) => a.name)).toEqual(['Today']);
});

test('the form refuses an ad with something missing, and says what', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness();
  const refused = async (overrides, words) => {
    const res = await post(admin, adBody(business, overrides));
    expect(res.status).toBe(400);
    expect(res.body.errors.join(' ')).toMatch(words);
  };

  await refused({ name: '' }, /name/i);
  await refused({ name: 'x'.repeat(61) }, /60 characters/);
  await refused({ businessId: 'BIZ-NOPE' }, /business/i);
  await refused({ spot: 'LEFT' }, /spot/i);
  await refused({ states: [] }, /at least one state/i);
  await refused({ states: ['VIC', 'XX'] }, /not an Australian state/i);
  await refused({ startDate: adDay(5), endDate: adDay(2) }, /on or after the start date/);
  await refused({ startDate: adDay(-9), endDate: adDay(-2) }, /already passed/);
  await refused({ startDate: '2031-02-30' }, /start date and an end date/);
  await refused({ show: { kind: 'still', desktop: { picture: adPicture('desktop') } } }, /picture for the phone strip/);
  await refused({ show: { kind: 'gif' } }, /still picture or a moving banner/);
  expect(await BannerAd.countDocuments()).toBe(0);
});

test('a moving banner needs the video and a backup still picture for each shape', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness();

  const noBackup = await post(admin, adBody(business, {
    show: { kind: 'moving', desktop: { video: video() }, phone: { video: video(), picture: adPicture('phone') } },
  }));
  expect(noBackup.status).toBe(400);
  expect(noBackup.body.errors).toEqual(['Add the backup still picture for the desktop strip.']);

  const ok = await post(admin, adBody(business, {
    show: {
      kind: 'moving',
      desktop: { video: video(), picture: adPicture('desktop') },
      phone: { video: video(), picture: adPicture('phone') },
    },
  }));
  expect(ok.status).toBe(201);
  expect(ok.body.ad.show.desktop.video.duration).toBe(5);
});

test('the national strip takes no states, and the in-list box takes one box picture', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness();

  const national = await post(admin, adBody(business, { spot: 'NATIONAL', states: ['VIC', 'NSW'] }));
  expect(national.status).toBe(201);
  expect(national.body.ad.states).toEqual([]);

  const noBox = await post(admin, adBody(business, { spot: 'IN_LIST' }));
  expect(noBox.status).toBe(400);
  expect(noBox.body.errors).toEqual(['Add the picture for the box.']);

  const box = await post(admin, adBody(business, {
    spot: 'IN_LIST',
    show: { kind: 'still', box: { picture: adPicture('box') }, desktop: { picture: adPicture('desktop') } },
  }));
  expect(box.status).toBe(201);
  expect(box.body.ad.show.box.picture.width).toBe(600);
  expect(box.body.ad.show.desktop).toBeUndefined(); // a strip picture has no place on a box ad
});

test('exactly one tap action: nothing, link, menu or flyer, video, call or WhatsApp - each with its own detail', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness();
  const flyer = { ...adPicture('box'), format: 'pdf' };
  let day = 1;
  // Each ad gets its own dates so the three places per state never fill up here.
  const tapped = (tap) => {
    day += 40;
    return post(admin, adBody(business, { tap, startDate: adDay(day), endDate: adDay(day + 5) }));
  };
  const refused = async (tap, words) => {
    const res = await tapped(tap);
    expect(res.status).toBe(400);
    expect(res.body.errors.join(' ')).toMatch(words);
  };

  await refused({ type: 'email' }, /what happens when the ad is tapped/);
  await refused({ type: 'link', url: 'sweets.example' }, /full web address/);
  await refused({ type: 'call', phone: '12345' }, /Australian phone number/);
  await refused({ type: 'whatsapp', phone: '03 9123 4567' }, /Australian mobile number/); // landline
  await refused({ type: 'file' }, /menu or flyer file/);
  await refused({ type: 'video' }, /video that plays/);

  const link = await tapped({ type: 'link', url: 'https://sweets.example/diwali', phone: '0412345678' });
  expect(link.status).toBe(201);
  expect(link.body.ad.tap).toEqual({ type: 'link', url: 'https://sweets.example/diwali' }); // the stray number is dropped

  expect((await tapped({ type: 'call', phone: '(03) 9123 4567' })).body.ad.tap).toEqual({ type: 'call', phone: '0391234567' });
  expect((await tapped({ type: 'call', phone: '1300 123 456' })).body.ad.tap.phone).toBe('1300123456');
  expect((await tapped({ type: 'whatsapp', phone: '+61 412 345 678' })).body.ad.tap).toEqual({ type: 'whatsapp', phone: '+61412345678' });
  expect((await tapped({ type: 'file', file: flyer })).body.ad.tap.file.format).toBe('pdf');
  expect((await tapped({ type: 'video', video: video(45) })).body.ad.tap.video.duration).toBe(45);
  expect((await tapped({ type: 'none' })).body.ad.tap).toEqual({ type: 'none' });
});

test('a state has three places per spot: the fourth ad for the same dates is refused, naming the state', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness({ name: 'Sri Krishna Sweets' });
  for (const name of ['One', 'Two', 'Three']) {
    expect((await post(admin, adBody(business, { name }))).status).toBe(201);
  }

  const fourth = await post(admin, adBody(business, { name: 'Four' }));
  expect(fourth.status).toBe(409);
  expect(fourth.body.code).toBe('SPOT_FULL');
  expect(fourth.body.full).toHaveLength(1);
  expect(fourth.body.full[0]).toMatchObject({ state: 'VIC', taken: 3, places: 3, freeAfter: adDay(30) });
  expect(fourth.body.message).toMatch(/^Victoria is full on Local top banner for those dates: 3 of 3 places are taken \(Sri Krishna Sweets/);

  // Another state, another spot, or dates after the three end: all still free.
  expect((await post(admin, adBody(business, { name: 'NSW', states: ['NSW'] }))).status).toBe(201);
  expect((await post(admin, adBody(business, {
    name: 'Box', spot: 'IN_LIST', show: { kind: 'still', box: { picture: adPicture('box') } },
  }))).status).toBe(201);
  expect((await post(admin, adBody(business, { name: 'Later', startDate: adDay(31), endDate: adDay(60) }))).status).toBe(201);

  // An ad for two states is refused when either one is full, and only the full one is named.
  const both = await post(admin, adBody(business, { name: 'Both', states: ['VIC', 'QLD'] }));
  expect(both.status).toBe(409);
  expect(both.body.full.map((f) => f.state)).toEqual(['VIC']);
  expect(await BannerAd.countDocuments({ name: { $in: ['Four', 'Both'] } })).toBe(0);
});

test('places are counted at the busiest moment, so back-to-back ads never block one that spans them', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness();
  // Three ads one after another: at most one holds a place on any day.
  await createBannerAd({ business, startDate: adDay(1), endDate: adDay(10) });
  await createBannerAd({ business, startDate: adDay(11), endDate: adDay(20) });
  await createBannerAd({ business, startDate: adDay(21), endDate: adDay(30) });
  expect((await post(admin, adBody(business, { name: 'Span 1' }))).status).toBe(201);
  expect((await post(admin, adBody(business, { name: 'Span 2' }))).status).toBe(201);

  // Now three overlap on every day of the period; a third spanning ad has no room.
  const full = await post(admin, adBody(business, { name: 'Span 3' }));
  expect(full.status).toBe(409);
  // An ad that only touches the last full day is refused too; one starting the day after is fine.
  expect((await post(admin, adBody(business, { startDate: adDay(30), endDate: adDay(40) }))).status).toBe(409);
  expect((await post(admin, adBody(business, { startDate: adDay(31), endDate: adDay(40) }))).status).toBe(201);
});

test('the national strip has its own three places, separate from the local ones', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness();
  const national = (name) => post(admin, adBody(business, { name, spot: 'NATIONAL', states: [] }));
  for (const name of ['N1', 'N2', 'N3']) expect((await national(name)).status).toBe(201);

  const fourth = await national('N4');
  expect(fourth.status).toBe(409);
  expect(fourth.body.message).toMatch(/^Australia is full on National strip/);
  // Three national ads take nothing from Victoria's local places.
  expect((await post(admin, adBody(business))).status).toBe(201);
});

test('pausing an ad frees its place; it can come back only while a place is free; ending is final', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness();
  const ids = [];
  for (const name of ['One', 'Two', 'Three']) ids.push((await post(admin, adBody(business, { name }))).body.ad.adId);

  const paused = await setStatus(admin, ids[0], 'pause');
  expect(paused.body.ad.label).toBe('paused');
  const replacement = await post(admin, adBody(business, { name: 'Replacement' }));
  expect(replacement.status).toBe(201);

  const back = await setStatus(admin, ids[0], 'activate');
  expect(back.status).toBe(409);
  expect(back.body.code).toBe('SPOT_FULL');

  const ended = await setStatus(admin, ids[1], 'end');
  expect(ended.body.ad.label).toBe('ended');
  expect((await setStatus(admin, ids[0], 'activate')).body.ad.label).toBe('upcoming'); // the ended ad's place is free

  expect((await setStatus(admin, ids[1], 'activate')).status).toBe(400);
  expect((await setStatus(admin, ids[1], 'pause')).status).toBe(400);
  expect((await setStatus(admin, ids[2], 'sell')).status).toBe(400);
  // A new ad can also be saved paused, holding no place.
  expect((await post(admin, adBody(business, { name: 'Draft', status: 'paused' }))).body.ad.status).toBe('paused');
});

test('editing an ad re-checks the places (leaving the ad itself out) and clears what it no longer uses', async () => {
  const destroy = jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  const admin = await asAdmin();
  const business = await createBannerBusiness();
  const first = (await post(admin, adBody(business, { name: 'Mine', tap: { type: 'link', url: 'https://a.example/x' } }))).body.ad;
  await post(admin, adBody(business, { name: 'Two' }));
  await post(admin, adBody(business, { name: 'Three' }));
  const put = (body) => api('put', `${ADS}/${first.adId}`, admin).send(body);

  // Victoria is full, yet the ad can still be edited: its own place does not count against it.
  const renamed = await put({ ...adBody(business, { name: 'Mine, renamed' }), show: first.show, tap: { type: 'call', phone: '0412345678' } });
  expect(renamed.status).toBe(200);
  expect(renamed.body.ad.name).toBe('Mine, renamed');
  expect(renamed.body.ad.tap).toEqual({ type: 'call', phone: '0412345678' }); // the old link is gone
  expect(destroy).not.toHaveBeenCalled(); // same pictures, nothing to remove

  // Moving it into a full state is refused and changes nothing.
  await createBannerAd({ business, states: ['NSW'], startDate: adDay(1), endDate: adDay(30) });
  await createBannerAd({ business, states: ['NSW'], startDate: adDay(1), endDate: adDay(30) });
  await createBannerAd({ business, states: ['NSW'], startDate: adDay(1), endDate: adDay(30) });
  const moved = await put({ ...adBody(business, { states: ['NSW'] }), show: first.show });
  expect(moved.status).toBe(409);
  expect((await BannerAd.findOne({ adId: first.adId }).lean()).states).toEqual(['VIC']);

  // Changing it to an in-list box drops the strip pictures, from the ad and from Cloudinary.
  const boxed = await put(adBody(business, { spot: 'IN_LIST', show: { kind: 'still', box: { picture: adPicture('box') } } }));
  expect(boxed.status).toBe(200);
  expect(boxed.body.ad.show.desktop).toBeUndefined();
  expect(destroy.mock.calls.map((c) => c[0]).sort()).toEqual(
    [first.show.desktop.picture.publicId, first.show.phone.picture.publicId].sort()
  );
});

test('an ended ad cannot be edited', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness();
  const ad = await createBannerAd({ business, startDate: adDay(-10), endDate: adDay(-1) });
  const res = await api('put', `${ADS}/${ad.adId}`, admin).send(adBody(business));
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/Book again/);
});

test('an ad that never ran can be deleted with its files; an ad that has been shown can only be ended', async () => {
  const destroy = jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  const admin = await asAdmin();
  const fresh = await createBannerAd();
  const shown = await createBannerAd({ states: ['NSW'] });

  // The public counter adds a view to the second ad.
  expect((await api('post', `/api/bannerAds/impression/${shown.adId}`)).status).toBe(200);

  const refused = await api('delete', `${ADS}/${shown.adId}`, admin);
  expect(refused.status).toBe(400);
  expect(refused.body.code).toBe('AD_HAS_RUN');
  expect(await BannerAd.countDocuments({ adId: shown.adId })).toBe(1);
  expect((await setStatus(admin, shown.adId, 'end')).body.ad.label).toBe('ended');
  expect((await api('get', `${ADS}/${shown.adId}`, admin)).body.ad.counters.impressions).toBe(1);

  const removed = await api('delete', `${ADS}/${fresh.adId}`, admin);
  expect(removed.status).toBe(200);
  expect(await BannerAd.countDocuments({ adId: fresh.adId })).toBe(0);
  expect(destroy.mock.calls.map((c) => c[0]).sort()).toEqual(
    [fresh.show.desktop.picture.publicId, fresh.show.phone.picture.publicId].sort()
  );
});

test('"Book again" makes a copy that shares the artwork; deleting the copy keeps the files the original uses', async () => {
  const destroy = jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  const admin = await asAdmin();
  const business = await createBannerBusiness();
  const original = (await post(admin, adBody(business))).body.ad;

  const copy = await post(admin, {
    ...adBody(business, { startDate: adDay(31), endDate: adDay(60) }),
    show: original.show,
    copiedFrom: original.adId,
  });
  expect(copy.status).toBe(201);
  expect(copy.body.ad.copiedFrom).toBe(original.adId);
  expect(copy.body.ad.show.desktop.picture.publicId).toBe(original.show.desktop.picture.publicId);

  expect((await api('delete', `${ADS}/${copy.body.ad.adId}`, admin)).status).toBe(200);
  expect(destroy).not.toHaveBeenCalled();
});

test('the board shows what runs where today, what is booked for later, and what ends within 14 days', async () => {
  const admin = await asAdmin();
  const sweets = await createBannerBusiness({ name: 'Sri Krishna Sweets' });
  const travel = await createBannerBusiness({ name: 'Namaste Travel' });
  await createBannerAd({ business: sweets, name: 'Sweets VIC', states: ['VIC', 'NSW'], startDate: adDay(-3), endDate: adDay(5) });
  await createBannerAd({ business: travel, name: 'Travel VIC', states: ['VIC'], startDate: adDay(-3), endDate: adDay(40) });
  await createBannerAd({ business: travel, name: 'Travel later', states: ['VIC'], startDate: adDay(3), endDate: adDay(9) });
  await createBannerAd({ business: travel, name: 'Travel paused', states: ['VIC'], status: 'paused' });
  await createBannerAd({ business: travel, name: 'Travel over', states: ['VIC'], startDate: adDay(-9), endDate: adDay(-1) });
  await createBannerAd({ business: sweets, name: 'Sweets national', spot: 'NATIONAL', startDate: adDay(-1), endDate: adDay(14) });

  const { body } = await api('get', '/api/admin/bannerAds/board', admin);
  expect(body.spots.map((s) => s.name)).toEqual(['National strip', 'Local top banner', 'In-list box']);
  expect(body.spots.every((s) => s.on === false)).toBe(true);

  const [national, localTop, inList] = body.spots;
  expect(national.rows).toHaveLength(1);
  expect(national.rows[0]).toMatchObject({ stateName: 'Australia', places: 3, taken: 1, free: 2 });

  const row = (state) => localTop.rows.find((r) => r.state === state);
  expect(localTop.rows).toHaveLength(8);
  expect(row('VIC')).toMatchObject({ taken: 2, free: 1 });
  expect(row('VIC').running.map((a) => a.businessName).sort()).toEqual(['Namaste Travel', 'Sri Krishna Sweets']);
  expect(row('VIC').upcoming.map((a) => a.name)).toEqual(['Travel later']);
  expect(row('NSW')).toMatchObject({ taken: 1, free: 2 });
  expect(row('QLD')).toMatchObject({ taken: 0, free: 3 });
  expect(inList.rows.every((r) => r.taken === 0)).toBe(true);

  // Running ads that end within 14 days, soonest first; not the paused, upcoming or long-running ones.
  expect(body.endingSoonDays).toBe(14);
  expect(body.endingSoon.map((a) => [a.name, a.daysLeft])).toEqual([['Sweets VIC', 5], ['Sweets national', 14]]);
  expect(body.endingSoon[0]).toMatchObject({ spotName: 'Local top banner', states: ['VIC', 'NSW'], businessName: 'Sri Krishna Sweets' });
});

test('the businesses list says how many ads each business has, and a business with ads cannot be deleted', async () => {
  const admin = await asAdmin();
  const sweets = await createBannerBusiness({ name: 'Sri Krishna Sweets' });
  const travel = await createBannerBusiness({ name: 'Namaste Travel' });
  await createBannerAd({ business: sweets });
  await createBannerAd({ business: sweets, states: ['NSW'], status: 'paused' });

  const { businesses } = (await api('get', '/api/admin/bannerAds/businesses', admin)).body;
  const adCount = (name) => businesses.find((b) => b.name === name).adCount;
  expect(adCount('Sri Krishna Sweets')).toBe(2);
  expect(adCount('Namaste Travel')).toBe(0);

  expect((await api('delete', `/api/admin/bannerAds/businesses/${sweets.businessId}`, admin)).status).toBe(400);
  expect((await api('delete', `/api/admin/bannerAds/businesses/${travel.businessId}`, admin)).status).toBe(200);
});

test('a business gets a random code from the site; a second business with the same name is refused, brackets and capitals included', async () => {
  const admin = await asAdmin();
  let n = 0;
  const add = (name) => api('post', '/api/admin/bannerAds/businesses', admin).send({ name, contact: { email: `owner${n++}@test.dev` }, businessId: 'BIZ-MINE' });

  const first = await add('Desify (our own ads)');
  expect(first.status).toBe(201);
  expect(first.body.business.businessId).toMatch(/^BIZ-[A-Z0-9]{4}$/);
  expect(first.body.business.businessId).not.toBe('BIZ-MINE'); // a code sent by the form is ignored

  for (const name of ['Desify (our own ads)', 'DESIFY (OUR OWN ADS)', '  Desify (our own ads) ']) {
    const again = await add(name);
    expect(again.status).toBe(400);
    expect(again.body.message).toBe('A business with this name already exists');
  }
  expect((await add('Desify our own ads')).status).toBe(201); // a different name
  expect((await add('C++ Tutors (Perth) [new]')).status).toBe(201); // symbols no longer break the check
  expect((await add('c++ tutors (perth) [new]')).status).toBe(400);

  // Renaming one business to another's name is refused too; keeping its own name is fine.
  const id = first.body.business.businessId;
  const put = (name) => api('put', `/api/admin/bannerAds/businesses/${id}`, admin).send({ name });
  expect((await put('desify OUR own ads')).status).toBe(400);
  expect((await put('Desify (our own ads)')).status).toBe(200);
});

test('one ABN belongs to one business, and a shared email needs a yes first', async () => {
  const admin = await asAdmin();
  const add = (body) => api('post', '/api/admin/bannerAds/businesses', admin).send(body);
  const travel = await add({ name: 'Namaste Travel', abn: '12 345 678 901', contact: { email: 'Bookings@Travel.example' } });
  expect(travel.status).toBe(201);

  // The same ABN, however it is spaced, is refused and names the business that has it.
  const sameAbn = await add({ name: 'Namaste Tours', abn: '12345678901', contact: { email: 'tours@travel.example' } });
  expect(sameAbn.status).toBe(400);
  expect(sameAbn.body).toMatchObject({ code: 'ABN_IN_USE', message: 'This ABN is already used by Namaste Travel. An ABN belongs to one business.' });
  // No ABN at all is never a clash.
  expect((await add({ name: 'No ABN One', contact: { email: 'one@test.dev' } })).status).toBe(201);
  expect((await add({ name: 'No ABN Two', abn: '', contact: { email: 'two@test.dev' } })).status).toBe(201);

  // The same email (capitals ignored) asks first, and is saved once confirmed.
  const shared = { name: 'Namaste Catering', contact: { email: 'bookings@travel.example' } };
  const asked = await add(shared);
  expect(asked.status).toBe(409);
  expect(asked.body).toMatchObject({ code: 'EMAIL_IN_USE', usedBy: 'Namaste Travel', message: 'This email is already used by Namaste Travel. Save anyway?' });
  const confirmed = await add({ ...shared, confirmSharedEmail: true });
  expect(confirmed.status).toBe(201);

  // A broken or missing email is refused by the server itself.
  expect((await add({ name: 'Bad Email', contact: { email: 'not-an-email' } })).status).toBe(400);
  expect((await add({ name: 'No Email' })).status).toBe(400);
  expect((await add({ contact: { email: 'x@test.dev' } })).body.message).toBe('Give the business a name.');

  // Editing follows the same rules and never counts a business against itself.
  const id = confirmed.body.business.businessId;
  const put = (body) => api('put', `/api/admin/bannerAds/businesses/${id}`, admin).send(body);
  expect((await put({ name: 'Namaste Catering', contact: { email: 'catering@travel.example' } })).status).toBe(200);
  expect((await put({ abn: '12 345 678 901' })).body.code).toBe('ABN_IN_USE');
  expect((await put({ contact: { email: 'bookings@travel.example' } })).body.code).toBe('EMAIL_IN_USE');
  expect((await put({ contact: { email: 'bookings@travel.example' }, confirmSharedEmail: true })).status).toBe(200);
  expect((await put({ abn: '98 765 432 109' })).status).toBe(200);
  expect((await put({ abn: '98765432109', name: 'Namaste Catering' })).status).toBe(200); // its own ABN and name
});

test('when a new random code is already taken, the site quietly picks another one', async () => {
  const admin = await asAdmin();
  const business = await createBannerBusiness({ businessId: 'BIZ-AAAA' });
  const taken = await createBannerAd({ business, adId: 'AD-AAAAAA', states: ['NSW'] });

  // Math.random is made to give the taken code twice, then a free one.
  const values = [10 / 36 + 10 / 36 ** 2 + 10 / 36 ** 3 + 10 / 36 ** 4 + 10 / 36 ** 5 + 10 / 36 ** 6 + 1e-12];
  const random = jest.spyOn(Math, 'random');
  random.mockReturnValueOnce(values[0]).mockReturnValueOnce(values[0]);

  const made = await api('post', '/api/admin/bannerAds/businesses', admin).send({ name: 'Second Co', contact: { email: 'b@test.dev' } });
  expect(made.status).toBe(201);
  expect(made.body.business.businessId).not.toBe('BIZ-AAAA');
  expect(random.mock.calls.length).toBeGreaterThanOrEqual(3);

  random.mockReturnValueOnce(values[0]).mockReturnValueOnce(values[0]);
  const ad = await post(admin, adBody(business));
  expect(ad.status).toBe(201);
  expect(ad.body.ad.adId).not.toBe(taken.adId);
  expect(await BannerAd.countDocuments()).toBe(2);
});

// ---- File checks ----

// Stands in for Cloudinary: reports the given facts for whatever is uploaded.
const cloudinaryReports = (facts) =>
  jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation((opts, cb) => ({
    end: (buffer) => cb(null, {
      secure_url: `https://res.cloudinary.com/demo/${opts.resource_type}/upload/v1/${opts.folder}/up.${facts.format}`,
      public_id: `${opts.folder}/up`,
      bytes: buffer.length,
      ...facts,
    }),
  }));
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', pdf: 'application/pdf' };
const upload = (admin, { purpose, variant, ext = 'jpg', bytes = 1000 }) => {
  const req = api('post', '/api/admin/bannerAds/upload', admin).field('purpose', purpose);
  if (variant) req.field('variant', variant);
  return req.attach('file', Buffer.alloc(bytes), { filename: `file.${ext}`, contentType: TYPES[ext] });
};
const check = (res, name) => res.body.checks.find((c) => c.name === name);

test('a picture is OK when it has the right shape and at least the smallest size; the exact pixels do not matter', async () => {
  jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  const admin = await asAdmin();

  cloudinaryReports({ format: 'jpg', width: 1456, height: 180 });
  const exact = await upload(admin, { purpose: 'picture', variant: 'desktop' });
  expect(exact.status).toBe(201);
  expect(exact.body.checks.map((c) => [c.name, c.ok])).toEqual([['Type', true], ['Size', true], ['Weight', true]]);
  expect(exact.body.asset).toMatchObject({ publicId: 'tagtelugudev/banner-ads/up', resourceType: 'image', width: 1456, height: 180 });

  jest.restoreAllMocks();
  jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  cloudinaryReports({ format: 'png', width: 2912, height: 362 }); // bigger and a pixel or two off
  expect((await upload(admin, { purpose: 'picture', variant: 'desktop', ext: 'png' })).status).toBe(201);

  jest.restoreAllMocks();
  const destroyed = jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  cloudinaryReports({ format: 'png', width: 1024, height: 1024 }); // a square picture for a strip
  const square = await upload(admin, { purpose: 'picture', variant: 'desktop', ext: 'png' });
  expect(square.status).toBe(400);
  expect(square.body.code).toBe('FILE_NOT_OK');
  expect(check(square, 'Size')).toMatchObject({ ok: false, value: '1024 x 1024', message: 'wrong shape - make it 1456 x 180' });
  expect(destroyed).toHaveBeenCalledWith('tagtelugudev/banner-ads/up', { resource_type: 'image' }); // not kept

  jest.restoreAllMocks();
  jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  cloudinaryReports({ format: 'jpg', width: 364, height: 45 }); // right shape, too small
  const small = await upload(admin, { purpose: 'picture', variant: 'desktop' });
  expect(check(small, 'Size').message).toBe('too small - at least 728 x 90, best 1456 x 180');
});

test('a file of the wrong type or over the weight limit is refused before it is sent anywhere', async () => {
  const sent = cloudinaryReports({ format: 'jpg', width: 1456, height: 180 });
  const admin = await asAdmin();

  const gif = await upload(admin, { purpose: 'picture', variant: 'desktop', ext: 'gif' });
  expect(gif.status).toBe(400);
  expect(gif.body.message).toMatch(/GIFs are not accepted/);

  const pdfAsPicture = await upload(admin, { purpose: 'picture', variant: 'box', ext: 'pdf' });
  expect(check(pdfAsPicture, 'Type')).toMatchObject({ ok: false, value: 'PDF', message: 'must be JPG, PNG, WEBP' });

  const heavy = await upload(admin, { purpose: 'picture', variant: 'box', bytes: 6 * 1024 * 1024 });
  expect(heavy.status).toBe(400);
  expect(check(heavy, 'Weight')).toMatchObject({ ok: false, value: '6.0 MB', message: 'limit is 5 MB' });

  expect((await upload(admin, { purpose: 'poster', variant: 'box' })).status).toBe(400);
  expect((await upload(admin, { purpose: 'picture', variant: 'tablet' })).status).toBe(400);
  expect((await upload(await createUser(), { purpose: 'picture', variant: 'box' })).status).toBe(403);
  expect(sent).not.toHaveBeenCalled();
});

test('a moving banner must be an MP4 no longer than the seconds each ad stays on screen', async () => {
  jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  const admin = await asAdmin();

  cloudinaryReports({ format: 'mp4', width: 1456, height: 180, duration: 5.1 }); // tools rarely export exactly 5.0
  const ok = await upload(admin, { purpose: 'moving', variant: 'desktop', ext: 'mp4' });
  expect(ok.status).toBe(201);
  expect(ok.body.asset).toMatchObject({ resourceType: 'video', duration: 5.1 });

  jest.restoreAllMocks();
  jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  cloudinaryReports({ format: 'mp4', width: 1920, height: 1080, duration: 10 });
  const long = await upload(admin, { purpose: 'moving', variant: 'desktop', ext: 'mp4' });
  expect(long.status).toBe(400);
  expect(check(long, 'Length')).toMatchObject({ ok: false, value: '10.0 seconds', message: 'must be 5 seconds or less' });
  expect(check(long, 'Size').ok).toBe(false);

  // The owner raises "seconds per ad" to 10: the same length is now fine.
  await api('put', '/api/admin/platform-settings/banner-ads', admin).send({ secondsPerAd: 10 });
  jest.restoreAllMocks();
  cloudinaryReports({ format: 'mp4', width: 1456, height: 180, duration: 10 });
  expect((await upload(admin, { purpose: 'moving', variant: 'desktop', ext: 'mp4' })).status).toBe(201);
});

test('a menu or flyer is a PDF or a picture; a tapped video is an MP4 within the length and weight limits', async () => {
  jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  const admin = await asAdmin();

  cloudinaryReports({ format: 'pdf', width: 595, height: 842 });
  const pdf = await upload(admin, { purpose: 'flyer', ext: 'pdf' });
  expect(pdf.status).toBe(201);
  expect(pdf.body.checks.map((c) => c.name)).toEqual(['Type', 'Weight']); // any shape, any number of pages

  expect(check(await upload(admin, { purpose: 'flyer', ext: 'mp4' }), 'Type').message).toBe('must be PDF, JPG, PNG, WEBP');
  expect(check(await upload(admin, { purpose: 'flyer', ext: 'pdf', bytes: 11 * 1024 * 1024 }), 'Weight').message).toBe('limit is 10 MB');

  jest.restoreAllMocks();
  jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  cloudinaryReports({ format: 'mp4', width: 1080, height: 1920, duration: 60.2 });
  expect((await upload(admin, { purpose: 'tapVideo', ext: 'mp4' })).status).toBe(201); // any shape

  jest.restoreAllMocks();
  jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  cloudinaryReports({ format: 'mp4', width: 1080, height: 1920, duration: 75 });
  const long = await upload(admin, { purpose: 'tapVideo', ext: 'mp4' });
  expect(check(long, 'Length').message).toBe('must be 60 seconds or less');
});

test('a file picked on the form and then swapped can be removed, but never one a saved ad uses', async () => {
  const destroy = jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
  const admin = await asAdmin();
  const ad = await createBannerAd();
  const remove = (publicId) => api('post', '/api/admin/bannerAds/delete-asset', admin).send({ publicId, resourceType: 'image' });

  expect((await remove(ad.show.desktop.picture.publicId)).status).toBe(200);
  expect(destroy).not.toHaveBeenCalled();
  expect((await remove('tagtelugudev/threads/someone-elses')).status).toBe(400);
  expect((await remove('tagtelugudev/banner-ads/swapped')).status).toBe(200);
  expect(destroy).toHaveBeenCalledWith('tagtelugudev/banner-ads/swapped', { resource_type: 'image' });
});

test('the daily tidy-up deletes banner files older than a day that no ad uses, and nothing else', async () => {
  const ad = await createBannerAd(); // uses two pictures
  const paused = await createBannerAd({ states: ['NSW'], status: 'paused', tap: { type: 'video', video: video(30) } });
  const now = Date.now();
  const hoursAgo = (h) => new Date(now - h * 3600 * 1000).toISOString();
  const folder = 'tagtelugudev/banner-ads';
  const inFolder = {
    image: [
      { public_id: ad.show.desktop.picture.publicId, created_at: hoursAgo(400) },    // old, but an ad uses it
      { public_id: paused.show.phone.picture.publicId, created_at: hoursAgo(400) },  // used by a paused ad
      { public_id: `${folder}/left-behind-last-week`, created_at: hoursAgo(170) },
      { public_id: `${folder}/picked-an-hour-ago`, created_at: hoursAgo(1) },        // someone may still be on the form
      { public_id: 'tagtelugudev/banner-ads-other/not-ours', created_at: hoursAgo(900) }, // a look-alike folder
    ],
    video: [
      { public_id: paused.tap.video.publicId, created_at: hoursAgo(50) },            // used as a tapped video
      { public_id: `${folder}/abandoned-video`, created_at: hoursAgo(30) },
    ],
  };
  const list = jest.spyOn(cloudinary.api, 'resources').mockImplementation(async (opts) => ({ resources: inFolder[opts.resource_type] }));
  const remove = jest.spyOn(cloudinary.api, 'delete_resources').mockResolvedValue({});

  const out = await sweepUnusedBannerFiles({ now });
  expect(out).toEqual({ checked: 6, deleted: 2 });
  expect(list.mock.calls.every(([opts]) => opts.prefix === `${folder}/`)).toBe(true); // only the banner ads folder
  expect(remove.mock.calls).toEqual([
    [[`${folder}/left-behind-last-week`], { type: 'upload', resource_type: 'image' }],
    [[`${folder}/abandoned-video`], { type: 'upload', resource_type: 'video' }],
  ]);

  // Nothing unused and old enough: nothing is deleted.
  remove.mockClear();
  inFolder.image = inFolder.image.slice(0, 2);
  inFolder.video = inFolder.video.slice(0, 1);
  expect(await sweepUnusedBannerFiles({ now })).toEqual({ checked: 3, deleted: 0 });
  expect(remove).not.toHaveBeenCalled();
});

// ---- The public site until feature 1018 ----

test('the public site still asks for the old spots and always gets "no ad"; a tap on a link ad is counted and sent on', async () => {
  await createBannerAd({ states: ['NSW'] });
  for (const old of ['TOP-P1', 'EVENT-TOP-P1', 'THREAD-TOP-P1', 'BOTTOM-P1', 'LEFT', 'RIGHT']) {
    const res = await api('get', `/api/bannerAds/serve/${old}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, placement: old, ads: [] });
  }

  const ad = await createBannerAd({ tap: { type: 'link', url: 'https://sweets.example/diwali' } });
  const tap = await api('get', `/api/bannerAds/click/${ad.adId}`);
  expect(tap.status).toBe(302);
  expect(tap.headers.location).toBe('https://sweets.example/diwali');
  expect((await BannerAd.findOne({ adId: ad.adId }).lean()).counters.clicks).toBe(1);
  expect((await api('post', '/api/bannerAds/impression/AD-NOPE')).status).toBe(404);
});
