// Pure profile / preference / matching rules shared by the Node server and the
// in-browser local preview mode, so both behave the same way.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./options.js'));
  else root.FUMBLE_SHARED = factory(root.FUMBLE_OPTIONS);
})(typeof self !== 'undefined' ? self : this, function (O) {
  // Legacy "interested in" values -> the gender ids they cover (kept so older saved preferences keep working).
  const LEGACY_INTEREST = { women: ['woman'], men: ['man'], nonbinary: ['nonbinary'] };
  const ids = list => list.map(x => x.id);

  function ageFrom(birthdate, now = new Date()) {
    if (!birthdate) return null;
    const [y, m, d] = birthdate.split('-').map(Number);
    let age = now.getFullYear() - y;
    if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
    return age;
  }

  // Typed location -> approximate coordinates. Tries the whole text, then the part before the first comma,
  // then any comma-separated part, then the longest known place name contained in the text as whole words
  // (so "South London", "Croydon, Surrey" or "Near Tokyo" still resolve). Nicknames like "NYC" are mapped too.
  const normPlace = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[.'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  function cityLookup(key) {
    if (!key) return null;
    const aliases = O.cityAliases || {};
    const k = aliases[key] || key;
    return O.cities[k] || null;
  }
  let placeNames = null;
  function locate(city) {
    if (!city) return null;
    const whole = normPlace(city);
    let hit = cityLookup(whole);
    if (hit) return hit;
    const parts = String(city).split(/[,\/;|]| - /).map(normPlace).filter(Boolean);
    for (const p of parts) { hit = cityLookup(p); if (hit) return hit; }
    if (!placeNames) {
      placeNames = [...Object.keys(O.cities), ...Object.keys(O.cityAliases || {})].map(n => [normPlace(n), n]).filter(x => x[0].length >= 4)
        .sort((a, b) => b[0].length - a[0].length);
    }
    const hay = ' ' + whole + ' ';
    for (const [n] of placeNames) if (hay.includes(' ' + n + ' ')) { hit = cityLookup(n); if (hit) return hit; }
    return null;
  }

  // Discover order:
  //  1. people who already liked you first,
  //  2. within each group, nearest first: known distance (closest first), then the same location by name
  //     when the distance is unknown, then everyone else.
  // items: [{ liked, d, city }]; returns the items in order (stable for ties).
  const locationKey = c => String(c || '').toLowerCase().split(',')[0].trim();
  function orderDiscover(items, myCity) {
    const mine = locationKey(myCity);
    return items.map((it, i) => {
      const same = !!(mine && locationKey(it.city) === mine);
      return { it, i, liked: it.liked ? 0 : 1, rank: it.d != null ? 0 : same ? 1 : 2, d: it.d == null ? Infinity : it.d };
    }).sort((a, b) => a.liked - b.liked || a.rank - b.rank || (a.rank === 0 ? a.d - b.d : 0) || a.i - b.i).map(x => x.it);
  }

  function distanceKm(a, b) {
    if (!a || !b || a.lat == null || b.lat == null) return null;
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // Optional lat/lng sent with a profile when the person picked a place. Returns null (none sent),
  // { error } or { lat, lng } rounded to ~100 m (neighbourhood level).
  function pickedCoords(b) {
    const hasLat = b.lat !== undefined && b.lat !== null && b.lat !== '';
    const hasLng = b.lng !== undefined && b.lng !== null && b.lng !== '';
    if (!hasLat && !hasLng) return null;
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!hasLat || !hasLng || typeof b.lat === 'boolean' || typeof b.lng === 'boolean' || !isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return fail('Please pick your location again.');
    return { lat: Math.round(lat * 1e3) / 1e3, lng: Math.round(lng * 1e3) / 1e3 };
  }

  const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
  // Multi-line profile text (bio, prompt answers): keep line breaks, normalise \r\n / \r to \n,
  // drop other control characters, collapse runs of blank lines, trim the ends.
  const multiline = (v, max) => String(v == null ? '' : v)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim().slice(0, max).trim();
  const fail = msg => ({ error: msg });

  // Basic strength check: block the passwords attackers try first, and passwords built from the email.
  const COMMON = new Set(['password', 'password1', 'password123', 'passw0rd', '12345678', '123456789', '1234567890', 'qwertyui', 'qwerty123', 'qwertyuiop', 'iloveyou', 'letmein1', 'letmein123', 'welcome1', 'welcome123', 'abc12345', 'football', 'princess', 'sunshine', 'admin123', 'monkey123', 'dragon123', '11111111', '00000000', 'trustno1', 'baseball', 'superman', 'starwars', 'whatever', 'computer', 'liverpool', 'arsenal1', 'chelsea1', 'london123', 'fumble123', 'intentionality']);
  function passwordWeakness(password, email) {
    const p = password.toLowerCase();
    if (COMMON.has(p) || COMMON.has(p.replace(/[0-9!._-]+$/, ''))) return 'That password is too easy to guess. Please choose a less common one.';
    if (/^(.)\1+$/.test(password) || /^(0123456789|1234567890|abcdefghij)/.test(p)) return 'That password is too easy to guess. Please choose a less common one.';
    const local = String(email || '').split('@')[0];
    if (local.length >= 3 && p.includes(local)) return 'Please choose a password that does not contain your email address.';
    if (new Set(p).size < 4) return 'That password is too easy to guess. Please use a mix of characters.';
    return null;
  }

  function validateSignup(b) {
    const email = str(b.email, 200).normalize('NFKC').toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Please enter a valid email address.');
    const password = String(b.password || '');
    if (password.length < 8) return fail('Passwords need at least 8 characters.');
    if (password.length > 200) return fail('That password is too long.');
    const weak = passwordWeakness(password, email);
    if (weak) return fail(weak);
    const displayName = str(b.displayName, 40);
    if (!displayName) return fail('What should people call you?');
    return { value: { email, password, displayName } };
  }

  function validateProfile(b, current) {
    const out = {};
    if (b.displayName !== undefined) { out.display_name = str(b.displayName, 40); if (!out.display_name) return fail('Please add a display name.'); }
    if (b.birthdate !== undefined) {
      const bd = str(b.birthdate, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(bd) || isNaN(Date.parse(bd))) return fail('Please enter your date of birth.');
      const age = ageFrom(bd);
      if (age < 18) return fail('You need to be 18 or over to use this app.');
      if (age > 110) return fail('Please check your date of birth.');
      out.birthdate = bd;
    }
    if (b.gender !== undefined) {
      // Older clients may still send the former gender id "spectrasexual" (now "spectragender").
      if (b.gender === 'spectrasexual') b = Object.assign({}, b, { gender: 'spectragender' });
      if (b.gender && !ids(O.genders).includes(b.gender)) return fail('Please pick a gender from the list.');
      out.gender = b.gender || null;
    }
    if (b.city !== undefined) {
      out.city = str(b.city, 60);
      const ll = locate(out.city);
      out.lat = ll ? ll[0] : null; out.lng = ll ? ll[1] : null;
      // A location picked with the search checker or the map sends its own coordinates.
      const picked = pickedCoords(b);
      if (picked && picked.error) return picked;
      if (picked) { out.lat = picked.lat; out.lng = picked.lng; }
      else if (current && out.city === String(current.city || '') && current.lat != null && current.lng != null) {
        // Same location text saved again: keep the coordinates chosen earlier (e.g. Greenwich, New York).
        out.lat = current.lat; out.lng = current.lng;
      }
    }
    if (b.bio !== undefined) out.bio = multiline(b.bio, 600);
    if (b.prompts !== undefined) {
      const r = validatePrompts(b.prompts);
      if (r.error) return r;
      out.prompts = JSON.stringify(r.value);
    }
    return { value: out };
  }

  // ---------- Children, lifestyle, political views, safety & relationship types ----------
  const CHILDREN_STATUS = ['', 'no', 'yes'];
  const LIFESTYLE_STATUS = ['', 'no', 'yes', 'prefer_not'];
  const CHILDREN_PREFS = ['any', 'no', 'yes'];
  const POLITICAL_CHOICES = ['left', 'centre', 'right', 'anarchist'];
  const POLITICAL_STATUS = ['', 'prefer_not', ...POLITICAL_CHOICES];
  const OFFENCE_STATUS = ['', 'no', 'yes'];
  const relIds = () => ids(O.relationshipTypes || []);
  // Stored JSON text (or an array) -> clean, de-duplicated list of known relationship type ids.
  function parseRelTypes(raw) {
    let a = raw;
    if (typeof raw === 'string') { try { a = JSON.parse(raw || '[]'); } catch { a = []; } }
    if (!Array.isArray(a)) return [];
    return [...new Set(a.filter(x => relIds().includes(x)))];
  }
  const hasChildrenOf = u => (u && CHILDREN_STATUS.includes(u.has_children) ? u.has_children : '');
  const smokesOf = u => (u && LIFESTYLE_STATUS.includes(u.smokes) ? u.smokes : '');
  const drinksOf = u => (u && LIFESTYLE_STATUS.includes(u.drinks) ? u.drinks : '');
  const drugsOf = u => (u && LIFESTYLE_STATUS.includes(u.drugs) ? u.drugs : '');
  const religiousOf = u => (u && LIFESTYLE_STATUS.includes(u.religious) ? u.religious : '');
  const politicalViewsOf = u => (u && POLITICAL_STATUS.includes(u.political_views) ? u.political_views : '');
  const violentSexualOffenceOf = u => (u && OFFENCE_STATUS.includes(u.violent_sexual_offence) ? u.violent_sexual_offence : '');
  const prefChildrenOf = u => (u && CHILDREN_PREFS.includes(u.pref_children) ? u.pref_children : 'any');
  const prefSmokesOf = u => (u && CHILDREN_PREFS.includes(u.pref_smokes) ? u.pref_smokes : 'any');
  const prefDrinksOf = u => (u && CHILDREN_PREFS.includes(u.pref_drinks) ? u.pref_drinks : 'any');
  const prefDrugsOf = u => (u && CHILDREN_PREFS.includes(u.pref_drugs) ? u.pref_drugs : 'any');
  const prefReligiousOf = u => (u && CHILDREN_PREFS.includes(u.pref_religious) ? u.pref_religious : 'any');
  function parsePrefPolitics(raw) {
    let a = raw;
    if (a == null || a === '' || a === 'any') return [];
    if (typeof raw === 'string') {
      try { a = JSON.parse(raw); } catch { a = [raw]; }
    }
    if (typeof a === 'string') a = (a === '' || a === 'any') ? [] : [a];
    if (!Array.isArray(a)) return [];
    return [...new Set(a.filter(x => POLITICAL_CHOICES.includes(x)))];
  }

  // Validate a relationship-type list from a request. Returns { value } or { error }.
  function validateRelTypes(v, what) {
    if (!Array.isArray(v)) return fail('Please choose ' + what + ' from the list.');
    if (v.some(x => typeof x !== 'string' || !relIds().includes(x))) return fail('Please choose ' + what + ' from the list.');
    return { value: [...new Set(v)] };
  }
  // Profile fields: hasChildren, smokes, drinks, drugs, religious, politicalViews, violentSexualOffence, relationshipTypes.
  function validateProfileExtras(b) {
    const out = {};
    const hc = b.hasChildren !== undefined ? b.hasChildren : b.has_children;
    if (hc !== undefined) {
      const v = hc == null ? '' : hc;
      if (typeof v !== 'string' || !CHILDREN_STATUS.includes(v)) return fail('Please pick a children option from the list.');
      out.has_children = v;
    }
    for (const [camel, snake, label] of [
      ['smokes', 'smokes', 'smoking'],
      ['drinks', 'drinks', 'drinking'],
      ['drugs', 'drugs', 'drugs'],
      ['religious', 'religious', 'religion'],
    ]) {
      const raw = b[camel] !== undefined ? b[camel] : b[snake];
      if (raw !== undefined) {
        const v = raw == null ? '' : raw;
        if (typeof v !== 'string' || !LIFESTYLE_STATUS.includes(v)) return fail('Please pick a ' + label + ' option from the list.');
        out[snake] = v;
      }
    }
    const pv = b.politicalViews !== undefined ? b.politicalViews : b.political_views;
    if (pv !== undefined) {
      const v = pv == null ? '' : pv;
      if (typeof v !== 'string' || !POLITICAL_STATUS.includes(v)) return fail('Please pick a political views option from the list.');
      out.political_views = v;
    }
    const vo = b.violentSexualOffence !== undefined ? b.violentSexualOffence : b.violent_sexual_offence;
    if (vo !== undefined) {
      const v = vo == null ? '' : vo;
      if (typeof v !== 'string' || !OFFENCE_STATUS.includes(v)) return fail('Please choose Yes or No.');
      out.violent_sexual_offence = v;
    }
    const rt = b.relationshipTypes !== undefined ? b.relationshipTypes : b.relationship_types;
    if (rt !== undefined) {
      const r = validateRelTypes(rt, 'relationship types');
      if (r.error) return r;
      out.relationship_types = JSON.stringify(r.value);
    }
    return { value: out };
  }
  // Preference fields: prefChildren, prefSmokes, prefDrinks, prefDrugs, prefReligious, prefPolitics, prefRelationshipTypes.
  function validatePrefExtras(b) {
    const out = {};
    for (const [camel, snake, label] of [
      ['prefChildren', 'pref_children', 'children'],
      ['prefSmokes', 'pref_smokes', 'smoking'],
      ['prefDrinks', 'pref_drinks', 'drinking'],
      ['prefDrugs', 'pref_drugs', 'drugs'],
      ['prefReligious', 'pref_religious', 'religion'],
    ]) {
      const raw = b[camel] !== undefined ? b[camel] : b[snake];
      if (raw !== undefined) {
        const v = raw == null || raw === '' ? 'any' : raw;
        if (typeof v !== 'string' || !CHILDREN_PREFS.includes(v)) return fail('Please pick a ' + label + ' preference from the list.');
        out[snake] = v;
      }
    }
    const pp = b.prefPolitics !== undefined ? b.prefPolitics : b.pref_politics;
    if (pp !== undefined) {
      if (pp == null || pp === '' || pp === 'any') {
        out.pref_politics = '[]';
      } else if (typeof pp === 'string') {
        let parsed = pp;
        if (pp.startsWith('[')) { try { parsed = JSON.parse(pp); } catch { return fail('Please pick political views from the list.'); } }
        if (Array.isArray(parsed)) {
          if (parsed.length === 1 && parsed[0] === 'any') out.pref_politics = '[]';
          else {
            const cleaned = parsed.filter(x => x !== 'any');
            if (cleaned.some(x => typeof x !== 'string' || !POLITICAL_CHOICES.includes(x))) return fail('Please pick political views from the list.');
            out.pref_politics = JSON.stringify([...new Set(cleaned)]);
          }
        } else if (POLITICAL_CHOICES.includes(parsed)) {
          out.pref_politics = JSON.stringify([parsed]);
        } else {
          return fail('Please pick political views from the list.');
        }
      } else if (Array.isArray(pp)) {
        const cleaned = pp.filter(x => x !== 'any' && x !== '');
        if (cleaned.some(x => typeof x !== 'string' || !POLITICAL_CHOICES.includes(x))) return fail('Please pick political views from the list.');
        out.pref_politics = JSON.stringify([...new Set(cleaned)]);
      } else {
        return fail('Please pick political views from the list.');
      }
    }
    const pr = b.prefRelationshipTypes !== undefined ? b.prefRelationshipTypes : b.pref_relationship_types;
    if (pr !== undefined) {
      const r = validateRelTypes(pr, 'relationship types');
      if (r.error) return r;
      out.pref_relationship_types = JSON.stringify(r.value);
    }
    return { value: out };
  }

  // ---------- Sexual orientation ----------
  const orientIds = () => ids(O.sexualOrientations || []);
  // Stored orientation -> known id or '' (unset).
  const orientationOf = u => (u && orientIds().includes(u.sexual_orientation) ? u.sexual_orientation : '');
  // Stored JSON text (or an array) -> clean, de-duplicated list of known orientation ids.
  function parseOrientations(raw) {
    let a = raw;
    if (typeof raw === 'string') { try { a = JSON.parse(raw || '[]'); } catch { a = []; } }
    if (!Array.isArray(a)) return [];
    return [...new Set(a.filter(x => orientIds().includes(x)))];
  }
  // Profile field: sexualOrientation (camelCase or snake_case). '' / null clears it.
  function validateOrientation(b) {
    const v0 = b.sexualOrientation !== undefined ? b.sexualOrientation : b.sexual_orientation;
    if (v0 === undefined) return { value: {} };
    const v = v0 == null ? '' : v0;
    if (typeof v !== 'string' || (v !== '' && !orientIds().includes(v))) return fail('Please pick a sexual orientation from the list.');
    return { value: { sexual_orientation: v } };
  }
  // Preference field: prefOrientations (camelCase or snake_case). Empty = everyone.
  function validatePrefOrientations(b) {
    let v = b.prefOrientations !== undefined ? b.prefOrientations : b.pref_orientations;
    if (v === undefined) return { value: {} };
    if (v == null) v = [];
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = [v]; } }
    if (!Array.isArray(v)) return fail('Please choose sexual orientations from the list.');
    if (v.some(x => typeof x !== 'string' || !orientIds().includes(x))) return fail('Please choose sexual orientations from the list.');
    return { value: { pref_orientations: JSON.stringify([...new Set(v)]) } };
  }

  // Children + relationship-type Discover filters set by the viewer (one-way: the viewer's own choices).
  //  - pref_children 'no'  -> hide people who have children
  //  - pref_children 'yes' -> only people who have children
  //  - pref_relationship_types non-empty -> candidate must be open to at least one of them
  function matchesYesNoPref(pref, val) {
    if (pref === 'no' && val === 'yes') return false;
    if (pref === 'yes' && val !== 'yes') return false;
    return true;
  }
  function matchesExtras(v, c) {
    if (!matchesYesNoPref(prefChildrenOf(v), hasChildrenOf(c))) return false;
    if (!matchesYesNoPref(prefSmokesOf(v), smokesOf(c))) return false;
    if (!matchesYesNoPref(prefDrinksOf(v), drinksOf(c))) return false;
    if (!matchesYesNoPref(prefDrugsOf(v), drugsOf(c))) return false;
    if (!matchesYesNoPref(prefReligiousOf(v), religiousOf(c))) return false;
    const wantPol = parsePrefPolitics(v && v.pref_politics);
    if (wantPol.length && !wantPol.includes(politicalViewsOf(c))) return false;
    const want = parseRelTypes(v && v.pref_relationship_types);
    if (want.length) {
      const theirs = parseRelTypes(c && c.relationship_types);
      if (!want.some(x => theirs.includes(x))) return false;
    }
    // pref_orientations non-empty -> candidate's sexual orientation must be one of them
    const wantO = parseOrientations(v && v.pref_orientations);
    if (wantO.length && !wantO.includes(orientationOf(c))) return false;
    return true;
  }

  // ---------- Interests ----------
  // One interest: normalise, strip control characters, trim and collapse internal whitespace.
  function cleanInterest(v) {
    return String(v == null ? '' : v).normalize('NFKC')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  const interestKey = v => cleanInterest(v).toLowerCase();
  const INTEREST_MIN = (O.interestLimits && O.interestLimits.min) || 2;
  const INTEREST_MAX = (O.interestLimits && O.interestLimits.max) || 32;
  const INTEREST_COUNT = (O.interestLimits && O.interestLimits.count) || 12;
  // Curated interests keep their canonical casing when someone types them differently.
  const curatedByKey = () => new Map((O.interests || []).map(x => [interestKey(x), x]));

  // Stored JSON text (or an array) -> clean list of interest strings (lenient: drops bad entries).
  function parseInterests(raw) {
    let a = raw;
    if (typeof raw === 'string') { try { a = JSON.parse(raw || '[]'); } catch { a = []; } }
    if (!Array.isArray(a)) return [];
    const r = validateInterests(a.filter(x => typeof x === 'string'), { lenient: true });
    return r.value || [];
  }

  // Validate interests from a request. Trims, collapses spaces, 2–32 chars each, up to 12,
  // de-duplicated case-insensitively (first spelling kept; curated ones use the list casing).
  function validateInterests(v, opts = {}) {
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return fail('Please send interests as a list.'); } }
    if (!Array.isArray(v)) return fail('Please send interests as a list.');
    const curated = curatedByKey();
    const out = [], seen = new Set();
    for (const item of v) {
      if (typeof item !== 'string') { if (opts.lenient) continue; return fail('Each interest needs to be text.'); }
      let t = cleanInterest(item).replace(/^#+\s*/, '').trim();
      if (!t) continue;
      if (t.length < INTEREST_MIN || t.length > INTEREST_MAX) {
        if (opts.lenient) { if (t.length > INTEREST_MAX) t = t.slice(0, INTEREST_MAX).trim(); else continue; }
        else return fail('Each interest needs to be between ' + INTEREST_MIN + ' and ' + INTEREST_MAX + ' characters.');
      }
      if (/[<>]/.test(t)) { if (opts.lenient) continue; return fail('Interests cannot contain < or >.'); }
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(curated.get(k) || t);
    }
    if (out.length > INTEREST_COUNT) {
      if (opts.lenient) out.length = INTEREST_COUNT;
      else return fail('You can add up to ' + INTEREST_COUNT + ' interests.');
    }
    return { value: out };
  }
  const hasInterest = (raw, tag) => { const k = interestKey(tag); return !!k && parseInterests(raw).some(x => interestKey(x) === k); };

  // ---------- Prompts ----------
  // Prompt 1 is always the mandatory "What I'm done with on dating apps"; prompts 2 & 3 are chosen
  // from the question list. Stored as a JSON object { promptId: answer } with prompt 1 first, then
  // prompts 2 & 3 in the order the person arranged them (object key order is preserved).
  const MANDATORY_PROMPT = O.mandatoryPrompt || 'done';
  const promptIds = () => ids(O.prompts || []);
  const promptLabelOf = id => ((O.prompts || []).find(p => p.id === id) || { label: id }).label;
  // Stored prompts (JSON text, object, or array of { prompt|id|question, answer }) -> ordered [[id, answer], ...]
  // with the mandatory prompt first.
  function promptEntries(raw) {
    let a = raw;
    if (typeof raw === 'string') { try { a = JSON.parse(raw || '{}'); } catch { a = {}; } }
    let pairs = [];
    if (Array.isArray(a)) pairs = a.filter(x => x && typeof x === 'object').map(x => [x.id || x.prompt || x.question, x.answer]);
    else if (a && typeof a === 'object') pairs = Object.entries(a);
    pairs = pairs.filter(([k, v]) => typeof k === 'string' && promptIds().includes(k) && typeof v === 'string' && v.trim());
    const seen = new Set();
    pairs = pairs.filter(([k]) => (seen.has(k) ? false : (seen.add(k), true)));
    return pairs.filter(([k]) => k === MANDATORY_PROMPT).concat(pairs.filter(([k]) => k !== MANDATORY_PROMPT));
  }
  // Validate prompts from a profile save. Prompt 1's answer must not be blank.
  function validatePrompts(raw) {
    let a = raw;
    if (typeof raw === 'string') { try { a = JSON.parse(raw); } catch { return fail('Please send prompts in the right format.'); } }
    if (a == null) a = {};
    if (typeof a !== 'object') return fail('Please send prompts in the right format.');
    let pairs;
    if (Array.isArray(a)) {
      pairs = [];
      for (const x of a) {
        if (!x || typeof x !== 'object') return fail('Please send prompts in the right format.');
        pairs.push([x.id || x.prompt || x.question, x.answer]);
      }
    } else pairs = Object.entries(a);
    const known = promptIds();
    const out = {};
    for (const [k, v] of pairs) {
      if (typeof k !== 'string' || !known.includes(k)) return fail('Please pick prompt questions from the list.');
      if (v != null && typeof v !== 'string') return fail('Prompt answers need to be text.');
      const t = multiline(v, 300);
      if (t && out[k] === undefined) out[k] = t;
    }
    if (!out[MANDATORY_PROMPT]) return fail('Please answer prompt 1, \u201c' + promptLabelOf(MANDATORY_PROMPT) + '\u201d. It\u2019s required.');
    const ordered = { [MANDATORY_PROMPT]: out[MANDATORY_PROMPT] };
    for (const [k, v] of Object.entries(out)) if (k !== MANDATORY_PROMPT) ordered[k] = v;
    return { value: ordered };
  }

  function parsePrefs(raw) {
    let p = {};
    try { p = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw || {}); } catch {}
    return Object.assign({}, O.defaultPrefs, p);
  }

  function validatePrefs(b) {
    const out = {};
    if (b.interestedIn !== undefined) {
      const arr = Array.isArray(b.interestedIn) ? b.interestedIn : [b.interestedIn];
      const allowed = new Set([...ids(O.interestedIn), ...ids(O.genderPrefs || []), ...ids(O.genders)]);
      // Older clients may still send the former gender id "spectrasexual" (now "spectragender").
      const given = arr.filter(x => x !== '' && x != null).map(x => (x === 'spectrasexual' ? 'spectragender' : x));
      const clean = [...new Set(given.filter(x => typeof x === 'string' && allowed.has(x)))];
      // Nothing selected (or Everyone) = open to everyone.
      if (given.length && !clean.length) return fail('Pick who you are interested in.');
      out.interestedIn = !clean.length || clean.includes('everyone') ? ['everyone'] : clean;
    }
    if (b.ageMin !== undefined || b.ageMax !== undefined) {
      const min = Math.round(Number(b.ageMin)), max = Math.round(Number(b.ageMax));
      if (!(min >= 18 && max <= 99 && min <= max)) return fail('Age range must be between 18 and 99, with the minimum no higher than the maximum.');
      out.ageMin = min; out.ageMax = max;
    }
    if (b.lookingFor !== undefined) {
      const arr = Array.isArray(b.lookingFor) ? b.lookingFor : [b.lookingFor];
      out.lookingFor = [...new Set(arr.filter(x => ids(O.lookingFor).includes(x)))];
    }
    if (b.maxDistanceKm !== undefined) {
      const km = Number(b.maxDistanceKm);
      if (!O.distances.some(d => d.km === km)) return fail('Please pick a distance from the list.');
      out.maxDistanceKm = km;
    }
    return { value: out };
  }

  // Gender preference entries: new-style gender ids match exactly; legacy women / men / nonbinary
  // keep matching the genders they always matched. Empty or Everyone = anyone.
  const interestedInGender = (prefs, gender) => {
    const list = Array.isArray(prefs.interestedIn) ? prefs.interestedIn : [];
    if (!list.length || list.includes('everyone')) return true;
    return list.some(x => x === gender || (LEGACY_INTEREST[x] || []).includes(gender));
  };

  // Does candidate c belong in viewer v's deck? Mutual on gender interest and age range,
  // one-way on distance (the viewer's own distance preference) and looking-for overlap.
  function compatible(v, c) {
    if (!c.birthdate || !c.gender) return false;
    const vp = parsePrefs(v.prefs), cp = parsePrefs(c.prefs);
    if (v.gender && !interestedInGender(vp, c.gender)) return false;
    if (c.gender && v.gender && !interestedInGender(cp, v.gender)) return false;
    const va = ageFrom(v.birthdate), ca = ageFrom(c.birthdate);
    if (ca != null && (ca < vp.ageMin || ca > vp.ageMax)) return false;
    if (va != null && (va < cp.ageMin || va > cp.ageMax)) return false;
    if (vp.lookingFor.length && cp.lookingFor.length && !vp.lookingFor.some(x => cp.lookingFor.includes(x))) return false;
    if (vp.maxDistanceKm > 0) {
      const d = distanceKm(v, c);
      if (d != null && d > vp.maxDistanceKm) return false;
    }
    return true;
  }

  function profileComplete(u, photoCount) {
    return !!(u.display_name && u.birthdate && u.gender && photoCount > 0);
  }

  // Photo comments / captions: single line, trimmed, whitespace collapsed, max 140 characters.
  const PHOTO_CAPTION_MAX = 140;
  function cleanPhotoCaption(v) {
    if (v == null) return { value: '' };
    if (typeof v !== 'string') return { error: 'Photo comments must be text.' };
    const t = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
    if ([...t].length > PHOTO_CAPTION_MAX) return { error: 'Photo comments can be up to ' + PHOTO_CAPTION_MAX + ' characters.' };
    return { value: t };
  }

  return { cleanPhotoCaption, PHOTO_CAPTION_MAX, ageFrom, locate, distanceKm, orderDiscover, locationKey, validateSignup, validateProfile, validatePrefs, parsePrefs, compatible, profileComplete, promptEntries, validatePrompts, MANDATORY_PROMPT, parseRelTypes, orientationOf, parseOrientations, validateOrientation, validatePrefOrientations, hasChildrenOf, smokesOf, drinksOf, drugsOf, religiousOf, politicalViewsOf, violentSexualOffenceOf, prefChildrenOf, prefSmokesOf, prefDrinksOf, prefDrugsOf, prefReligiousOf, parsePrefPolitics, validateProfileExtras, validatePrefExtras, matchesExtras, cleanInterest, interestKey, parseInterests, validateInterests, hasInterest };
});
