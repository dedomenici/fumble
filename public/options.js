// Shared vocabulary for profiles, preferences and prompts.
// Loaded by the browser (window.FUMBLE_OPTIONS) and by the Node server (require).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FUMBLE_OPTIONS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  return {
    // Gender identities. Existing ids (woman, man, nonbinary) are unchanged so saved profiles keep working.
    genders: [
      { id: 'woman', label: 'Female' },
      { id: 'man', label: 'Male' },
      { id: 'nonbinary', label: 'Non-binary' },
      { id: 'spectragender', label: 'Spectragender' },
      { id: 'trans_woman', label: 'Trans woman' },
      { id: 'trans_man', label: 'Trans man' },
      { id: 'genderqueer', label: 'Genderqueer' },
      { id: 'genderfluid', label: 'Genderfluid' },
      { id: 'agender', label: 'Agender' },
      { id: 'bigender', label: 'Bigender' },
      { id: 'two_spirit', label: 'Two-Spirit' },
      { id: 'intersex', label: 'Intersex' },
      { id: 'questioning', label: 'Questioning' },
      { id: 'prefer_not_to_say', label: 'Prefer not to say' },
    ],
    // Sexual orientations (profile) and "Looking for:" -> Sexual orientations (multi-select; empty = everyone).
    sexualOrientations: [
      { id: 'straight', label: 'Straight' },
      { id: 'gay', label: 'Gay' },
      { id: 'lesbian', label: 'Lesbian' },
      { id: 'bisexual', label: 'Bisexual' },
      { id: 'pansexual', label: 'Pansexual' },
      { id: 'queer', label: 'Queer' },
      { id: 'spectrasexual', label: 'Spectrasexual' },
      { id: 'asexual', label: 'Asexual' },
      { id: 'demisexual', label: 'Demisexual' },
      { id: 'questioning', label: 'Questioning' },
      { id: 'prefer_not_to_say', label: 'Prefer not to say' },
    ],
    // Legacy "interested in" values saved by earlier versions (still accepted and matched).
    interestedIn: [
      { id: 'women', label: 'Women' },
      { id: 'men', label: 'Men' },
      { id: 'nonbinary', label: 'Non-binary people' },
      { id: 'everyone', label: 'Everyone' },
    ],
    // "Looking for:" -> Gender types: the expanded gender list plus Everyone.
    genderPrefs: [
      { id: 'everyone', label: 'Everyone' },
      { id: 'woman', label: 'Female' },
      { id: 'man', label: 'Male' },
      { id: 'nonbinary', label: 'Non-binary' },
      { id: 'spectragender', label: 'Spectragender' },
      { id: 'trans_woman', label: 'Trans woman' },
      { id: 'trans_man', label: 'Trans man' },
      { id: 'genderqueer', label: 'Genderqueer' },
      { id: 'genderfluid', label: 'Genderfluid' },
      { id: 'agender', label: 'Agender' },
      { id: 'bigender', label: 'Bigender' },
      { id: 'two_spirit', label: 'Two-Spirit' },
      { id: 'intersex', label: 'Intersex' },
      { id: 'questioning', label: 'Questioning' },
      { id: 'prefer_not_to_say', label: 'Prefer not to say' },
    ],
    // "Looking for:" -> Children: multi-select; both or neither = no preference.
    childrenLookingFor: [
      { id: 'yes', label: 'With children' },
      { id: 'no', label: 'Without children' },
    ],
    lookingFor: [
      { id: 'relationship', label: 'A proper relationship' },
      { id: 'dates', label: 'Dates and see where it goes' },
      { id: 'casual', label: 'Something casual' },
      { id: 'friends', label: 'New friends, maybe more' },
      { id: 'unsure', label: 'Honestly, not sure yet' },
    ],
    // Children: the user's own status (profile) and what they want to see (dating preferences).
    childrenStatus: [
      { id: '', label: 'Prefer not to say' },
      { id: 'no', label: 'No' },
      { id: 'yes', label: 'Yes' },
    ],
    childrenPrefs: [
      { id: 'any', label: 'Everyone', hint: 'Show profiles of people with or without children' },
      { id: 'no', label: 'People without children', hint: 'Hide profiles of people with children' },
      { id: 'yes', label: 'People with children', hint: 'Only show profiles of people with children' },
    ],
    // Lifestyle & values (profile) and matching "Looking for" preferences.
    yesNoStatus: [
      { id: '', label: 'Prefer not to say' },
      { id: 'no', label: 'No' },
      { id: 'yes', label: 'Yes' },
    ],
    yesNoPref: [
      { id: 'any', label: "Don't mind" },
      { id: 'yes', label: 'Yes' },
      { id: 'no', label: 'No' },
    ],
    politicalViews: [
      { id: '', label: 'Prefer not to say' },
      { id: 'left', label: 'Left' },
      { id: 'centre', label: 'Centre' },
      { id: 'right', label: 'Right' },
      { id: 'anarchist', label: 'Anarchist' },
    ],
    politicalViewsPrefs: [
      { id: 'any', label: "Don't care" },
      { id: 'left', label: 'Left' },
      { id: 'centre', label: 'Centre' },
      { id: 'right', label: 'Right' },
      { id: 'anarchist', label: 'Anarchist' },
    ],
    offenceStatus: [
      { id: 'no', label: 'No' },
      { id: 'yes', label: 'Yes' },
    ],
    // Relationship types someone is open to / seeking. Ethical non-monogamy is listed prominently.
    relationshipTypes: [
      { id: 'long_term', label: 'Long-term relationship', short: 'Long-term' },
      { id: 'short_term', label: 'Short-term / casual', short: 'Short-term / casual' },
      { id: 'enm', label: 'Ethical non-monogamy', short: 'Ethical non-monogamy' },
      { id: 'open', label: 'Open relationship', short: 'Open relationship' },
      { id: 'polyamory', label: 'Polyamory', short: 'Polyamory' },
      { id: 'friends_first', label: 'Friends first', short: 'Friends first' },
      { id: 'figuring_it_out', label: 'Still figuring it out', short: 'Still figuring it out' },
    ],
    distances: [
      { km: 5, label: 'Within 5 km' },
      { km: 10, label: 'Within 10 km' },
      { km: 25, label: 'Within 25 km' },
      { km: 50, label: 'Within 50 km' },
      { km: 100, label: 'Within 100 km' },
      { km: 250, label: 'Within 250 km' },
      { km: 0, label: 'Anywhere / Worldwide' },
    ],
    // Grounded, human prompts for people tired of the big apps.
    // Prompt 1 is always the mandatory "What I'm done with on dating apps".
    mandatoryPrompt: 'done',
    // Prompts 2 & 3: people pick the question from this list (existing questions kept, plus new ones).
    prompts: [
      { id: 'done', label: "What I'm done with on dating apps" },
      { id: 'sunday', label: 'A good Sunday, for me, looks like' },
      { id: 'real', label: "You'll know I'm a real person because" },
      { id: 'greenflag', label: 'A green flag I look for' },
      { id: 'invite', label: "I'd love an invite to" },
      { id: 'tinygreen', label: 'A tiny green flag that immediately wins me over' },
      { id: 'lowstakes', label: 'My ideal low-stakes first meet' },
      { id: 'hill', label: "A hill I'll happily die on" },
      { id: 'obsessed', label: "Something I'm currently obsessed with" },
      { id: 'tenner', label: 'The best £10 you can spend in my neighbourhood' },
      { id: 'again', label: 'A film, album, or book I wish I could experience for the first time again' },
      { id: 'truths', label: 'Two truths and a mild exaggeration' },
      { id: 'warn', label: 'What my friends would warn you about (affectionately)' },
      { id: 'karaoke', label: 'My go-to karaoke or pub-jukebox track' },
      { id: 'greatsunday', label: 'What a genuinely great Sunday looks like' },
      { id: 'weirdgood', label: "Something I'm weirdly good at" },
      { id: 'askme', label: 'Ask me about…' },
    ],
    // Default questions for prompts 2 & 3 (the original second and third prompts).
    defaultPromptChoices: ['sunday', 'real'],
    // Approximate centres so distance preferences work from a typed location name.
    cities: {
      'london': [51.5074, -0.1278], 'croydon': [51.3762, -0.0982], 'brighton': [50.8225, -0.1372],
      'manchester': [53.4808, -2.2426], 'bristol': [51.4545, -2.5879], 'birmingham': [52.4862, -1.8904],
      'leeds': [53.8008, -1.5491], 'edinburgh': [55.9533, -3.1883], 'glasgow': [55.8642, -4.2518],
      'cardiff': [51.4816, -3.1791], 'oxford': [51.7520, -1.2577], 'cambridge': [52.2053, 0.1218],
      'liverpool': [53.4084, -2.9916], 'newcastle': [54.9783, -1.6178], 'sheffield': [53.3811, -1.4701],
      'nottingham': [52.9548, -1.1581], 'york': [53.9600, -1.0873], 'bath': [51.3811, -2.3590],
      'dublin': [53.3498, -6.2603], 'belfast': [54.5973, -5.9301], 'paris': [48.8566, 2.3522],
      'berlin': [52.5200, 13.4050], 'amsterdam': [52.3676, 4.9041], 'madrid': [40.4168, -3.7038],
      'barcelona': [41.3874, 2.1686], 'lisbon': [38.7223, -9.1393], 'rome': [41.9028, 12.4964],
      'new york': [40.7128, -74.0060], 'los angeles': [34.0522, -118.2437], 'dallas': [32.7767, -96.7970],
      'austin': [30.2672, -97.7431], 'chicago': [41.8781, -87.6298], 'toronto': [43.6532, -79.3832],
      'sydney': [-33.8688, 151.2093], 'melbourne': [-37.8136, 144.9631],
      // UK & Ireland
      'aberdeen': [57.1497, -2.0943], 'dundee': [56.4620, -2.9707], 'inverness': [57.4778, -4.2247], 'stirling': [56.1165, -3.9369],
      'swansea': [51.6214, -3.9436], 'newport': [51.5842, -2.9977], 'coventry': [52.4068, -1.5197], 'leicester': [52.6369, -1.1398],
      'derby': [52.9225, -1.4746], 'stoke on trent': [53.0027, -2.1794], 'wolverhampton': [52.5870, -2.1288], 'norwich': [52.6309, 1.2974],
      'ipswich': [52.0567, 1.1482], 'exeter': [50.7184, -3.5339], 'plymouth': [50.3755, -4.1427], 'bournemouth': [50.7192, -1.8808],
      'southampton': [50.9097, -1.4044], 'portsmouth': [50.8198, -1.0880], 'reading': [51.4543, -0.9781], 'milton keynes': [52.0406, -0.7594],
      'canterbury': [51.2802, 1.0789], 'hull': [53.7676, -0.3274], 'sunderland': [54.9069, -1.3838], 'middlesbrough': [54.5742, -1.2350],
      'preston': [53.7632, -2.7031], 'blackpool': [53.8175, -3.0357], 'bradford': [53.7960, -1.7594], 'chester': [53.1934, -2.8931],
      'derry': [54.9966, -7.3086], 'londonderry': [54.9966, -7.3086], 'cork': [51.8985, -8.4756], 'galway': [53.2707, -9.0568], 'limerick': [52.6638, -8.6267],
      // London areas
      'south london': [51.4500, -0.1000], 'north london': [51.5600, -0.1200], 'east london': [51.5300, -0.0300], 'west london': [51.5100, -0.2200],
      'central london': [51.5100, -0.1250], 'hackney': [51.5450, -0.0553], 'brixton': [51.4613, -0.1156], 'peckham': [51.4739, -0.0685],
      'camden': [51.5392, -0.1426], 'islington': [51.5416, -0.1022], 'shoreditch': [51.5265, -0.0787], 'greenwich': [51.4826, -0.0077],
      'lewisham': [51.4619, -0.0117], 'wimbledon': [51.4214, -0.2064], 'kingston': [51.4123, -0.3007], 'sutton': [51.3618, -0.1945],
      'bromley': [51.4060, 0.0132], 'stratford': [51.5416, -0.0030], 'clapham': [51.4620, -0.1380], 'richmond': [51.4613, -0.3037],
      // Europe
      'vienna': [48.2082, 16.3738], 'brussels': [50.8503, 4.3517], 'zurich': [47.3769, 8.5417], 'geneva': [46.2044, 6.1432],
      'copenhagen': [55.6761, 12.5683], 'stockholm': [59.3293, 18.0686], 'oslo': [59.9139, 10.7522], 'helsinki': [60.1699, 24.9384],
      'prague': [50.0755, 14.4378], 'warsaw': [52.2297, 21.0122], 'budapest': [47.4979, 19.0402], 'athens': [37.9838, 23.7275],
      'milan': [45.4642, 9.1900], 'venice': [45.4408, 12.3155], 'florence': [43.7696, 11.2558], 'naples': [40.8518, 14.2681],
      'munich': [48.1351, 11.5820], 'hamburg': [53.5511, 9.9937], 'cologne': [50.9375, 6.9603], 'lyon': [45.7640, 4.8357],
      'marseille': [43.2965, 5.3698], 'porto': [41.1579, -8.6291], 'valencia': [39.4699, -0.3763], 'seville': [37.3891, -5.9845],
      'ljubljana': [46.0569, 14.5058], 'zagreb': [45.8150, 15.9819], 'tallinn': [59.4370, 24.7536], 'riga': [56.9496, 24.1052],
      'vilnius': [54.6872, 25.2797], 'kyiv': [50.4501, 30.5234], 'istanbul': [41.0082, 28.9784], 'reykjavik': [64.1466, -21.9426],
      // Americas
      'san francisco': [37.7749, -122.4194], 'seattle': [47.6062, -122.3321], 'boston': [42.3601, -71.0589], 'washington': [38.9072, -77.0369],
      'miami': [25.7617, -80.1918], 'philadelphia': [39.9526, -75.1652], 'atlanta': [33.7490, -84.3880], 'denver': [39.7392, -104.9903],
      'portland': [45.5152, -122.6784], 'houston': [29.7604, -95.3698], 'vancouver': [49.2827, -123.1207], 'montreal': [45.5019, -73.5674],
      'ottawa': [45.4215, -75.6972], 'mexico city': [19.4326, -99.1332], 'buenos aires': [-34.6037, -58.3816], 'sao paulo': [-23.5505, -46.6333],
      'rio de janeiro': [-22.9068, -43.1729], 'santiago': [-33.4489, -70.6693], 'bogota': [4.7110, -74.0721], 'lima': [-12.0464, -77.0428],
      // Asia, Africa, Oceania
      'tokyo': [35.6762, 139.6503], 'osaka': [34.6937, 135.5023], 'kyoto': [35.0116, 135.7681], 'seoul': [37.5665, 126.9780],
      'beijing': [39.9042, 116.4074], 'shanghai': [31.2304, 121.4737], 'hong kong': [22.3193, 114.1694], 'taipei': [25.0330, 121.5654],
      'bangkok': [13.7563, 100.5018], 'singapore': [1.3521, 103.8198], 'kuala lumpur': [3.1390, 101.6869], 'mumbai': [19.0760, 72.8777],
      'delhi': [28.6139, 77.2090], 'new delhi': [28.6139, 77.2090], 'bangalore': [12.9716, 77.5946], 'dubai': [25.2048, 55.2708],
      'tel aviv': [32.0853, 34.7818], 'cape town': [-33.9249, 18.4241], 'johannesburg': [-26.2041, 28.0473], 'nairobi': [-1.2921, 36.8219],
      'lagos': [6.5244, 3.3792], 'cairo': [30.0444, 31.2357], 'marrakech': [31.6295, -7.9811], 'auckland': [-36.8509, 174.7645],
      'wellington': [-41.2866, 174.7756], 'brisbane': [-27.4698, 153.0251], 'perth': [-31.9523, 115.8613], 'adelaide': [-34.9285, 138.6007],
    },
    // Common nicknames / spellings -> a key in cities.
    cityAliases: {
      'nyc': 'new york', 'new york city': 'new york', 'brooklyn': 'new york', 'manhattan': 'new york', 'queens': 'new york',
      'greater london': 'london', 'ldn': 'london', 'mcr': 'manchester', 'brum': 'birmingham', 'edin': 'edinburgh',
      'la': 'los angeles', 'sf': 'san francisco', 'san fran': 'san francisco', 'dc': 'washington', 'washington dc': 'washington',
      'washington d c': 'washington', 'ciudad de mexico': 'mexico city', 'cdmx': 'mexico city', 'bombay': 'mumbai',
      'lisboa': 'lisbon', 'wien': 'vienna', 'praha': 'prague', 'koln': 'cologne', 'muenchen': 'munich', 'tokio': 'tokyo',
      'ba': 'buenos aires', 'hk': 'hong kong',
    },
    // Curated interests people can pick from (they can also add their own).
    interests: ['Live music', 'Film & cinema', 'Pub quizzes', 'Walking & hikes', 'Board games', 'Cooking', 'Art & galleries', 'Theatre',
      'Cycling', 'Coffee snob', 'Books', 'Sci-fi', 'Comedy', 'Vinyl & records', 'Sea swimming', 'Photography', 'Dogs', 'Cats', 'Travel',
      'Architecture', 'Gaming', 'Karaoke', 'Food markets', 'Podcasts'],
    interestLimits: { min: 2, max: 32, count: 12 },
    defaultPrefs: { interestedIn: ['everyone'], ageMin: 18, ageMax: 99, lookingFor: [], maxDistanceKm: 0 },
  };
});
