// Pure profile / preference / matching rules shared by the Node server and the
// in-browser local preview mode, so both behave the same way.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./options.js'));
  else root.FUMBLE_SHARED = factory(root.FUMBLE_OPTIONS);
})(typeof self !== 'undefined' ? self : this, function (O) {
  const GENDER_TO_INTEREST = { woman: 'women', man: 'men', nonbinary: 'nonbinary' };
  const ids = list => list.map(x => x.id);

  function ageFrom(birthdate, now = new Date()) {
    if (!birthdate) return null;
    const [y, m, d] = birthdate.split('-').map(Number);
    let age = now.getFullYear() - y;
    if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
    return age;
  }

  function locate(city) {
    if (!city) return null;
    const key = String(city).toLowerCase().split(',')[0].trim();
    return O.cities[key] || null;
  }

  function distanceKm(a, b) {
    if (!a || !b || a.lat == null || b.lat == null) return null;
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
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
      if (b.gender && !ids(O.genders).includes(b.gender)) return fail('Please pick a gender from the list.');
      out.gender = b.gender || null;
    }
    if (b.city !== undefined) {
      out.city = str(b.city, 60);
      const ll = locate(out.city);
      out.lat = ll ? ll[0] : null; out.lng = ll ? ll[1] : null;
    }
    if (b.bio !== undefined) out.bio = str(b.bio, 600);
    if (b.prompts !== undefined) {
      const p = {};
      for (const def of O.prompts) if (b.prompts && b.prompts[def.id]) p[def.id] = str(b.prompts[def.id], 300);
      out.prompts = JSON.stringify(p);
    }
    return { value: out };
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
      const clean = [...new Set(arr.filter(x => ids(O.interestedIn).includes(x)))];
      if (!clean.length) return fail('Pick who you are interested in.');
      out.interestedIn = clean.includes('everyone') ? ['everyone'] : clean;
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

  const interestedInGender = (prefs, gender) =>
    prefs.interestedIn.includes('everyone') || prefs.interestedIn.includes(GENDER_TO_INTEREST[gender]);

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

  return { ageFrom, locate, distanceKm, validateSignup, validateProfile, validatePrefs, parsePrefs, compatible, profileComplete };
});
