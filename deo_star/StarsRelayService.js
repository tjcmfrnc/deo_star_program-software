function StarsGame_dateKey_(value) {
  if (!value) return '';
  if (typeof value === 'string') {
    const match = value.match(/\d{4}-\d{2}-\d{2}/);
    if (match) return match[0];
  }
  const date = value instanceof Date ? value : new Date(value);
  if (isNaN(+date)) return '';
  return Utilities.formatDate(date, STARS_TZ, 'yyyy-MM-dd');
}

function StarsGame_addDays_(dateKey, amount) {
  const date = Stars_dateFromYMD_(dateKey);
  if (!date) return '';
  date.setDate(date.getDate() + Number(amount || 0));
  return Utilities.formatDate(date, STARS_TZ, 'yyyy-MM-dd');
}

function StarsGame_weekKeyForDate_(dateKey) {
  const date = Stars_dateFromYMD_(StarsGame_dateKey_(dateKey));
  if (!date) return '';
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return Utilities.formatDate(date, STARS_TZ, 'yyyy-MM-dd');
}

function StarsGame_calendarDay_(dateKey) {
  try {
    return Stars_resolveCalendarDate_(dateKey);
  } catch (_) {
    const date = Stars_dateFromYMD_(dateKey);
    const weekend = !!date && Stars_isWeekendDate_(date);
    return {
      date: dateKey,
      weekday: date
        ? ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getDay()]
        : '',
      operationDay: !weekend,
      nonWorkingDay: weekend,
      dailyLoginOpen: !weekend,
      name: weekend ? 'Weekend' : 'Operating Day'
    };
  }
}

function StarsGame_contextForWeekKey_(weekKeyValue, nowValue) {
  const weekKey = StarsGame_weekKeyForDate_(weekKeyValue);
  if (!weekKey) throw new Error('Game week is invalid.');

  const now = nowValue instanceof Date ? new Date(+nowValue) : new Date(nowValue || Date.now());
  const monday = Stars_dateFromYMD_(weekKey);
  const friday = new Date(+monday);
  friday.setDate(monday.getDate() + 4);

  const opensAt = new Date(+monday);
  opensAt.setHours(0, 0, 0, 0);
  const closesAt = new Date(+friday);
  closesAt.setHours(23, 59, 59, 999);

  const days = [];
  for (let index = 0; index < 5; index++) {
    const date = StarsGame_addDays_(weekKey, index);
    const calendar = StarsGame_calendarDay_(date);
    days.push({
      index: index,
      date: date,
      label: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'][index],
      playable: !calendar.nonWorkingDay,
      calendar: calendar,
      finale: false
    });
  }

  const playableDays = days.filter(function (day) { return day.playable; });
  const finalDay = playableDays.length ? playableDays[playableDays.length - 1] : null;
  if (finalDay) finalDay.finale = true;

  return {
    key: weekKey,
    title: STARS_GAME_TITLE_,
    gameVersion: StarsGame_gameVersion_(weekKey),
    startDate: weekKey,
    endDate: StarsGame_addDays_(weekKey, 4),
    opensAt: opensAt,
    closesAt: closesAt,
    status: now < opensAt ? 'Upcoming' : (now > closesAt ? 'Closed' : 'Active'),
    days: days,
    playableDays: playableDays,
    finalDate: finalDay ? finalDay.date : '',
    requiredParticipationDays: Math.min(3, playableDays.length)
  };
}

function StarsGame_weekContext_(nowValue) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  const today = StarsGame_dateKey_(now);
  return StarsGame_contextForWeekKey_(StarsGame_weekKeyForDate_(today), now);
}

function StarsGame_hash_(value) {
  const text = String(value || '');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function StarsGame_number_(seed, salt, min, max) {
  const low = Number(min || 0);
  const high = Math.max(low, Number(max || low));
  return low + (StarsGame_hash_(seed + '|' + salt) % (high - low + 1));
}

function StarsGame_gameVersion_(weekKey) {
  return String(weekKey || '') >= STARS_GAME_CATEGORY_ROTATION_START_WEEK_ ? 2 : 1;
}

function StarsGame_category_(codeValue) {
  const code = String(codeValue || 'NUMBER').trim().toUpperCase();
  const category = STARS_GAME_CATEGORY_META_[code] || STARS_GAME_CATEGORY_META_.NUMBER;
  return {
    code: category.code,
    label: category.label,
    icon: category.icon
  };
}

function StarsGame_categoryForDate_(weekKey, dateKey, isFinale) {
  if (StarsGame_gameVersion_(weekKey) < 2) return StarsGame_category_('NUMBER');
  if (isFinale) return StarsGame_category_('MIXED');

  const date = Stars_dateFromYMD_(StarsGame_dateKey_(dateKey));
  const categoryByDay = {
    1: 'NUMBER',
    2: 'WORD',
    3: 'LOGIC',
    4: 'CIPHER',
    5: 'MIXED'
  };
  return StarsGame_category_(date ? categoryByDay[date.getDay()] : 'NUMBER');
}

function StarsGame_seededOrder_(items, seed) {
  return (items || []).map(function (item, index) {
    return {
      item: item,
      index: index,
      rank: StarsGame_hash_(String(seed || '') + '|order|' + index)
    };
  }).sort(function (a, b) {
    return a.rank - b.rank || a.index - b.index;
  }).map(function (entry) {
    return entry.item;
  });
}

function StarsGame_choiceOptions_(correctValue, distractors, seed) {
  const values = [];
  const seen = {};
  [correctValue].concat(distractors || []).forEach(function (value) {
    const key = typeof value + ':' + String(value);
    if (seen[key] || values.length >= 4) return;
    seen[key] = true;
    values.push(value);
  });

  const ordered = StarsGame_seededOrder_(values, String(seed || '') + '|choices');
  return ordered.map(function (value, index) {
    return {
      key: ['A', 'B', 'C', 'D'][index],
      value: value,
      correct: value === correctValue
    };
  });
}

function StarsGame_optionSet_(answerValue, seed) {
  const answer = Number(answerValue);
  const values = [answer];
  let attempt = 1;

  while (values.length < 4 && attempt < 20) {
    const distance = StarsGame_number_(seed, 'distance-' + attempt, 1, 9) + attempt;
    let candidate = answer + (attempt % 2 ? distance : -distance);
    if (candidate < 0) candidate = answer + distance + attempt;
    if (values.indexOf(candidate) < 0) values.push(candidate);
    attempt++;
  }

  const ordered = values.slice().sort(function (a, b) {
    return StarsGame_hash_(seed + '|option|' + a) - StarsGame_hash_(seed + '|option|' + b);
  });

  return ordered.map(function (value, index) {
    return {
      key: ['A', 'B', 'C', 'D'][index],
      value: value,
      correct: value === answer
    };
  });
}

function StarsGame_numberFragment_(seed, index) {
  const type = StarsGame_number_(seed, 'type-' + index, 0, 4);
  const key = seed + '|fragment-' + index;
  let sequence = [];
  let answer = 0;

  if (type === 0) {
    const start = StarsGame_number_(key, 'start', 2, 15);
    const step = StarsGame_number_(key, 'step', 2, 8);
    sequence = [start, start + step, start + step * 2, start + step * 3];
    answer = start + step * 4;
  } else if (type === 1) {
    const start = StarsGame_number_(key, 'start', 1, 4);
    const multiplier = StarsGame_number_(key, 'multiplier', 2, 3);
    sequence = [start];
    for (let i = 1; i < 4; i++) sequence.push(sequence[i - 1] * multiplier);
    answer = sequence[3] * multiplier;
  } else if (type === 2) {
    const start = StarsGame_number_(key, 'start', 3, 14);
    const firstStep = StarsGame_number_(key, 'first-step', 1, 5);
    const secondStep = StarsGame_number_(key, 'second-step', 3, 8);
    sequence = [start];
    for (let i = 0; i < 4; i++) {
      sequence.push(sequence[i] + (i % 2 === 0 ? firstStep : secondStep));
    }
    answer = sequence[4] + firstStep;
  } else if (type === 3) {
    const start = StarsGame_number_(key, 'start', 1, 8);
    const baseStep = StarsGame_number_(key, 'base-step', 1, 4);
    sequence = [start];
    for (let i = 0; i < 4; i++) sequence.push(sequence[i] + baseStep + i * 2);
    answer = sequence[4] + baseStep + 8;
  } else {
    const first = StarsGame_number_(key, 'first', 1, 5);
    const second = StarsGame_number_(key, 'second', 2, 7);
    sequence = [first, second];
    for (let i = 2; i < 5; i++) sequence.push(sequence[i - 1] + sequence[i - 2]);
    answer = sequence[4] + sequence[3];
  }

  const options = StarsGame_optionSet_(answer, key);
  const correct = options.find(function (option) { return option.correct; });
  return {
    index: index,
    id: 'signal-' + (index + 1),
    label: 'Signal ' + (index + 1),
    prompt: 'What number completes the sequence?',
    category: StarsGame_category_('NUMBER'),
    display: {
      kind: 'sequence',
      items: sequence.slice()
    },
    sequence: sequence,
    options: options.map(function (option) {
      return { key: option.key, value: option.value };
    }),
    correctOption: correct ? correct.key : ''
  };
}

function StarsGame_wordBank_() {
  return [
    { left: ['Bird', 'Nest'], right: 'Bee', answer: 'Hive', distractors: ['Web', 'Den', 'Stable'] },
    { left: ['Puppy', 'Dog'], right: 'Kitten', answer: 'Cat', distractors: ['Cub', 'Rabbit', 'Foal'] },
    { left: ['Hand', 'Glove'], right: 'Foot', answer: 'Sock', distractors: ['Hat', 'Belt', 'Scarf'] },
    { left: ['Eye', 'See'], right: 'Ear', answer: 'Hear', distractors: ['Speak', 'Touch', 'Taste'] },
    { left: ['Book', 'Read'], right: 'Song', answer: 'Listen', distractors: ['Paint', 'Measure', 'Build'] },
    { left: ['Finger', 'Hand'], right: 'Toe', answer: 'Foot', distractors: ['Arm', 'Leg', 'Head'] },
    { left: ['Day', 'Sun'], right: 'Night', answer: 'Moon', distractors: ['Cloud', 'Rain', 'Wind'] },
    { left: ['Painter', 'Brush'], right: 'Writer', answer: 'Pen', distractors: ['Ruler', 'Camera', 'Hammer'] },
    { left: ['Calf', 'Cow'], right: 'Foal', answer: 'Horse', distractors: ['Sheep', 'Goat', 'Deer'] },
    { left: ['Chef', 'Kitchen'], right: 'Scientist', answer: 'Laboratory', distractors: ['Library', 'Theater', 'Stadium'] },
    { left: ['Clock', 'Time'], right: 'Thermometer', answer: 'Temperature', distractors: ['Distance', 'Speed', 'Weight'] },
    { left: ['Leaf', 'Tree'], right: 'Petal', answer: 'Flower', distractors: ['Root', 'Seed', 'Branch'] },
    { left: ['Captain', 'Ship'], right: 'Pilot', answer: 'Airplane', distractors: ['Train', 'Bicycle', 'Subway'] },
    { left: ['Fish', 'School'], right: 'Wolf', answer: 'Pack', distractors: ['Flock', 'Swarm', 'Colony'] },
    { left: ['Inch', 'Length'], right: 'Liter', answer: 'Volume', distractors: ['Time', 'Heat', 'Force'] },
    { left: ['Actor', 'Stage'], right: 'Athlete', answer: 'Field', distractors: ['Office', 'Studio', 'Workshop'] }
  ];
}

function StarsGame_wordFragment_(seed, index) {
  const bank = StarsGame_seededOrder_(StarsGame_wordBank_(), String(seed || '') + '|word-bank');
  const item = bank[index % bank.length];
  const options = StarsGame_choiceOptions_(item.answer, item.distractors, seed + '|word-' + index);
  const correct = options.find(function (option) { return option.correct; });
  const analogy = item.left[0] + ' : ' + item.left[1] + ' :: ' + item.right + ' : ?';
  return {
    index: index,
    id: 'signal-' + (index + 1),
    label: 'Signal ' + (index + 1),
    prompt: 'Complete the word connection.',
    category: StarsGame_category_('WORD'),
    display: { kind: 'analogy', text: analogy },
    sequence: [],
    options: options.map(function (option) {
      return { key: option.key, value: option.value };
    }),
    correctOption: correct ? correct.key : ''
  };
}

function StarsGame_logicFragment_(seed, index) {
  const names = ['Ava', 'Ben', 'Cara', 'Diego', 'Elle', 'Finn', 'Gia', 'Hugo', 'Iris', 'Jae', 'Kai', 'Lena'];
  const order = StarsGame_seededOrder_(names, seed + '|logic-names|' + index).slice(0, 4);
  const positionIndex = index % 4;
  const positionLabels = ['first', 'second', 'third', 'last'];
  const clues = StarsGame_seededOrder_([
    order[0] + ' finished before ' + order[1] + '.',
    order[1] + ' finished before ' + order[2] + '.',
    order[2] + ' finished before ' + order[3] + '.'
  ], seed + '|logic-clues|' + index);
  const answer = order[positionIndex];
  const options = StarsGame_choiceOptions_(answer, order.filter(function (name) {
    return name !== answer;
  }), seed + '|logic-' + index);
  const correct = options.find(function (option) { return option.correct; });
  return {
    index: index,
    id: 'signal-' + (index + 1),
    label: 'Signal ' + (index + 1),
    prompt: 'Who finished ' + positionLabels[positionIndex] + '?',
    category: StarsGame_category_('LOGIC'),
    display: {
      kind: 'clues',
      badge: 'Find ' + positionLabels[positionIndex],
      lines: clues
    },
    sequence: [],
    options: options.map(function (option) {
      return { key: option.key, value: option.value };
    }),
    correctOption: correct ? correct.key : ''
  };
}

function StarsGame_caesar_(word, shiftValue) {
  const shift = Number(shiftValue || 0) % 26;
  return String(word || '').toUpperCase().replace(/[A-Z]/g, function (letter) {
    return String.fromCharCode(((letter.charCodeAt(0) - 65 + shift) % 26) + 65);
  });
}

function StarsGame_cipherFragment_(seed, index) {
  const words = StarsGame_seededOrder_([
    'STAR', 'ORBIT', 'NOVA', 'COMET', 'SIGNAL', 'RELAY', 'LUNAR', 'SOLAR',
    'SPACE', 'LIGHT', 'METEOR', 'GALAXY', 'AURORA', 'ROCKET', 'COSMOS', 'PULSE'
  ], seed + '|cipher-words');
  const word = words[index % words.length];
  const shift = StarsGame_number_(seed, 'cipher-shift-' + index, 1, 5);
  const answer = StarsGame_caesar_(word, shift);
  const distractors = [];
  for (let offset = 1; offset < 4; offset++) {
    distractors.push(StarsGame_caesar_(word, ((shift + offset - 1) % 5) + 1));
  }
  const options = StarsGame_choiceOptions_(answer, distractors, seed + '|cipher-' + index);
  const correct = options.find(function (option) { return option.correct; });
  return {
    index: index,
    id: 'signal-' + (index + 1),
    label: 'Signal ' + (index + 1),
    prompt: 'Shift every letter forward ' + shift + ' place' + (shift === 1 ? '' : 's') + '. Which code is correct?',
    category: StarsGame_category_('CIPHER'),
    display: {
      kind: 'cipher',
      badge: 'Shift +' + shift,
      items: [word, '+' + shift, '?']
    },
    sequence: [],
    options: options.map(function (option) {
      return { key: option.key, value: option.value };
    }),
    correctOption: correct ? correct.key : ''
  };
}

function StarsGame_fragmentForCategory_(categoryCode, seed, index) {
  const code = String(categoryCode || 'NUMBER').toUpperCase();
  if (code === 'WORD') return StarsGame_wordFragment_(seed, index);
  if (code === 'LOGIC') return StarsGame_logicFragment_(seed, index);
  if (code === 'CIPHER') return StarsGame_cipherFragment_(seed, index);
  return StarsGame_numberFragment_(seed, index);
}

function StarsGame_fragment_(seed, index) {
  return StarsGame_numberFragment_(seed, index);
}

function StarsGame_missionForDate_(weekKey, dateKey, isFinale) {
  const seed = String(weekKey || '') + '|' + String(dateKey || '');
  const version = StarsGame_gameVersion_(weekKey);
  const category = StarsGame_categoryForDate_(weekKey, dateKey, isFinale);
  const categoryCodes = category.code === 'MIXED'
    ? StarsGame_seededOrder_(['NUMBER', 'WORD', 'LOGIC', 'CIPHER'], seed + '|mixed-finale')
    : Array(STARS_GAME_FRAGMENT_COUNT_).fill(category.code);
  const fragments = [];
  for (let index = 0; index < STARS_GAME_FRAGMENT_COUNT_; index++) {
    fragments.push(StarsGame_fragmentForCategory_(categoryCodes[index], seed, index));
  }
  return {
    weekKey: weekKey,
    date: dateKey,
    title: isFinale ? 'Final Transmission' : 'Daily Transmission',
    finale: !!isFinale,
    version: version,
    category: category,
    fragments: fragments,
    correctCode: fragments.map(function (fragment) { return fragment.correctOption; }).join('')
  };
}

function StarsGame_publicFragment_(fragment) {
  const category = fragment && fragment.category ? fragment.category : StarsGame_category_('NUMBER');
  const display = fragment && fragment.display && typeof fragment.display === 'object'
    ? fragment.display
    : {};
  return {
    index: Number(fragment.index || 0),
    id: String(fragment.id || ''),
    label: String(fragment.label || ''),
    prompt: String(fragment.prompt || ''),
    category: StarsGame_category_(category.code),
    display: {
      kind: String(display.kind || 'sequence'),
      text: String(display.text || ''),
      badge: String(display.badge || ''),
      items: Array.isArray(display.items) ? display.items.slice() : [],
      lines: Array.isArray(display.lines) ? display.lines.map(String) : []
    },
    sequence: Array.isArray(fragment.sequence) ? fragment.sequence.slice() : [],
    options: (fragment.options || []).map(function (option) {
      return { key: String(option.key || ''), value: option.value };
    })
  };
}

function StarsGame_fragmentIndexesForMember_(memberIndex, memberCount, fragmentCount) {
  const totalMembers = Math.max(1, Number(memberCount || 1));
  const totalFragments = Math.max(1, Number(fragmentCount || STARS_GAME_FRAGMENT_COUNT_));
  const bucketCount = Math.min(totalMembers, totalFragments);
  const bucket = Math.max(0, Number(memberIndex || 0)) % bucketCount;
  const assigned = [];
  for (let index = 0; index < totalFragments; index++) {
    if (index % bucketCount === bucket) assigned.push(index);
  }
  return assigned;
}

function StarsGame_answerMap_(value) {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function StarsGame_consensusOption_(fragmentVotes) {
  const stats = {};
  (fragmentVotes || []).forEach(function (vote) {
    if (!stats[vote.option]) stats[vote.option] = { count: 0, firstAt: Number.POSITIVE_INFINITY };
    stats[vote.option].count++;
    if (vote.submittedMs && vote.submittedMs < stats[vote.option].firstAt) {
      stats[vote.option].firstAt = vote.submittedMs;
    }
  });
  return Object.keys(stats).sort(function (a, b) {
    return stats[b].count - stats[a].count || stats[a].firstAt - stats[b].firstAt || a.localeCompare(b);
  })[0] || '';
}

function StarsGame_dailyOutcome_(sessions, mission, rosterSize) {
  const submitted = (sessions || []).filter(function (session) {
    return String(session && session.status || '').toLowerCase() === 'submitted' && !!session.submittedAt;
  });
  const votes = (mission.fragments || []).map(function () { return []; });
  const participants = {};

  submitted.forEach(function (session) {
    const email = String(session.userEmail || '').trim().toLowerCase();
    if (email) participants[email] = String(session.userName || '').trim() || prettifyFromEmail_(email);
    const answers = StarsGame_answerMap_(session.answers);
    Object.keys(answers).forEach(function (key) {
      const index = Number(key);
      const option = String(answers[key] || '').trim().toUpperCase();
      if (!votes[index] || !/^[A-D]$/.test(option)) return;
      votes[index].push({
        option: option,
        email: email,
        submittedAt: session.submittedAt,
        submittedMs: +(session.submittedAt instanceof Date ? session.submittedAt : new Date(session.submittedAt)) || 0
      });
    });
  });

  const sortedSessions = submitted.slice().sort(function (a, b) {
    return (+new Date(a.submittedAt || 0)) - (+new Date(b.submittedAt || 0));
  });
  const covered = {};
  let completedAt = '';
  let correctCompletedAt = '';
  const runningVotes = (mission.fragments || []).map(function () { return []; });
  sortedSessions.forEach(function (session) {
    const answers = StarsGame_answerMap_(session.answers);
    Object.keys(answers).forEach(function (key) {
      const index = Number(key);
      const option = String(answers[key] || '').trim().toUpperCase();
      if (index < 0 || index >= mission.fragments.length || !/^[A-D]$/.test(option)) return;
      covered[index] = true;
      runningVotes[index].push({
        option: option,
        submittedMs: +(session.submittedAt instanceof Date ? session.submittedAt : new Date(session.submittedAt)) || 0
      });
    });
    if (!completedAt && Object.keys(covered).length === mission.fragments.length) {
      completedAt = session.submittedAt;
    }
    if (!correctCompletedAt) {
      const runningCode = runningVotes.map(StarsGame_consensusOption_).join('');
      if (runningCode.length === mission.fragments.length && runningCode === mission.correctCode) {
        correctCompletedAt = session.submittedAt;
      }
    }
  });

  const fragments = votes.map(function (fragmentVotes, index) {
    const consensus = StarsGame_consensusOption_(fragmentVotes);
    const correctOption = String(mission.fragments[index].correctOption || '');
    return {
      index: index,
      transmitted: fragmentVotes.length,
      consensus: consensus,
      correctOption: correctOption,
      correct: !!consensus && consensus === correctOption
    };
  });

  const correctFragments = fragments.filter(function (fragment) { return fragment.correct; }).length;
  const participantEmails = Object.keys(participants);
  const denominator = Math.max(1, Number(rosterSize || 1));
  const participationRate = Math.min(100, Math.round((participantEmails.length / denominator) * 1000) / 10);
  const missionPoints = correctFragments * 5 + Math.round(participationRate / 10);
  const teamCode = fragments.map(function (fragment) { return fragment.consensus || '-'; }).join('');

  return {
    teamCode: teamCode,
    correctCode: mission.correctCode,
    complete: fragments.every(function (fragment) { return !!fragment.consensus; }),
    correct: fragments.every(function (fragment) { return fragment.correct; }),
    correctFragments: correctFragments,
    missionPoints: missionPoints,
    participantCount: participantEmails.length,
    participationRate: participationRate,
    participantEmails: participantEmails,
    participantNames: participantEmails.map(function (email) { return participants[email]; }),
    completedAt: completedAt,
    correctCompletedAt: correctCompletedAt,
    fragments: fragments
  };
}

function StarsGame_eligibleParticipants_(sessions, finalDate, requiredDays) {
  const byEmail = {};
  (sessions || []).forEach(function (session) {
    if (String(session && session.status || '').toLowerCase() !== 'submitted' || !session.submittedAt) return;
    const email = String(session.userEmail || '').trim().toLowerCase();
    const date = StarsGame_dateKey_(session.gameDate);
    if (!email || !date) return;
    if (!byEmail[email]) {
      byEmail[email] = {
        email: email,
        name: String(session.userName || '').trim() || prettifyFromEmail_(email),
        dates: {}
      };
    }
    byEmail[email].dates[date] = true;
  });

  return Object.keys(byEmail).map(function (email) { return byEmail[email]; })
    .filter(function (participant) {
      const dates = Object.keys(participant.dates);
      return dates.length >= Number(requiredDays || 0) && (!finalDate || !!participant.dates[finalDate]);
    })
    .sort(function (a, b) {
      return a.name.localeCompare(b.name) || a.email.localeCompare(b.email);
    })
    .map(function (participant) {
      return {
        email: participant.email,
        name: participant.name,
        days: Object.keys(participant.dates).length
      };
    });
}

function StarsGame_groupRoster_(groupId, viewer) {
  const id = String(groupId || '').trim();
  const byEmail = {};
  (StarsGroupMembers_list_() || []).forEach(function (member) {
    if (String(member.groupId || '').trim() !== id) return;
    const email = String(member.email || '').trim().toLowerCase();
    if (!email) return;
    byEmail[email] = {
      email: email,
      name: String(member.name || '').trim() || prettifyFromEmail_(email)
    };
  });

  const viewerEmail = String(viewer && viewer.email || '').trim().toLowerCase();
  if (viewerEmail && !byEmail[viewerEmail]) {
    byEmail[viewerEmail] = {
      email: viewerEmail,
      name: String(viewer && viewer.name || '').trim() || prettifyFromEmail_(viewerEmail)
    };
  }

  return Object.keys(byEmail).map(function (email) { return byEmail[email]; })
    .sort(function (a, b) { return a.email.localeCompare(b.email); });
}

function StarsGame_groupPublicById_(groupId, fallbackName) {
  const id = String(groupId || '').trim();
  const group = (StarsGroups_list_() || []).find(function (item) {
    return String(item.id || '') === id;
  });
  if (group) return StarsGroups_publicGroup_(group);
  return {
    id: id,
    name: String(fallbackName || 'Team'),
    code: 'TEAM',
    color: '#2563EB',
    icon: 'fa-people-group'
  };
}

function StarsGame_groupWeekScore_(groupId, sessions, context, rosterSize) {
  const id = String(groupId || '').trim();
  const groupSessions = (sessions || []).filter(function (session) {
    return String(session.groupId || '').trim() === id;
  });
  const days = [];
  let totalPoints = 0;
  let totalParticipation = 0;

  (context.playableDays || []).forEach(function (day) {
    const mission = StarsGame_missionForDate_(context.key, day.date, day.finale);
    const outcome = StarsGame_dailyOutcome_(groupSessions.filter(function (session) {
      return StarsGame_dateKey_(session.gameDate) === day.date;
    }), mission, rosterSize);
    totalPoints += outcome.missionPoints;
    totalParticipation += outcome.participationRate;
    days.push({ day: day, mission: mission, outcome: outcome });
  });

  const finalResult = days.find(function (item) { return item.day.date === context.finalDate; }) || null;
  return {
    groupId: id,
    missionPoints: totalPoints,
    participationRate: days.length ? Math.round((totalParticipation / days.length) * 10) / 10 : 0,
    finalOutcome: finalResult ? finalResult.outcome : null,
    days: days,
    sessions: groupSessions
  };
}

function StarsGame_rankWinnerCandidates_(candidates) {
  return (candidates || []).filter(function (candidate) {
    return candidate && candidate.finalOutcome && candidate.finalOutcome.correct;
  }).slice().sort(function (a, b) {
    const aCompleted = +(new Date(a.finalOutcome.correctCompletedAt || a.finalOutcome.completedAt || 0)) || Number.POSITIVE_INFINITY;
    const bCompleted = +(new Date(b.finalOutcome.correctCompletedAt || b.finalOutcome.completedAt || 0)) || Number.POSITIVE_INFINITY;
    return Number(b.missionPoints || 0) - Number(a.missionPoints || 0) ||
      aCompleted - bCompleted ||
      String(a.groupId || '').localeCompare(String(b.groupId || ''));
  });
}

function StarsGame_rewardReference_(weekKey, group) {
  const suffix = String(group && (group.code || group.id) || 'TEAM')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 20) || 'TEAM';
  return 'GAME-' + String(weekKey || '').replace(/-/g, '') + '-' + suffix;
}

function StarsGame_finalizeWeekUnlocked_(weekKey, now, sessions) {
  const context = StarsGame_contextForWeekKey_(weekKey, now);
  const submitted = (sessions || []).filter(function (session) {
    return session.weekKey === context.key && String(session.status || '').toLowerCase() === 'submitted';
  });
  const groupIds = Array.from(new Set(submitted.map(function (session) {
    return String(session.groupId || '').trim();
  }).filter(Boolean)));

  const candidates = StarsGame_rankWinnerCandidates_(groupIds.map(function (groupId) {
    const groupSessions = submitted.filter(function (session) { return session.groupId === groupId; });
    const rosterSize = groupSessions.reduce(function (max, session) {
      return Math.max(max, Number(session.rosterSize || 1));
    }, 1);
    return StarsGame_groupWeekScore_(groupId, groupSessions, context, rosterSize);
  }));

  if (!candidates.length) {
    StarsGame_writeWinner_({
      weekKey: context.key,
      title: STARS_GAME_TITLE_,
      status: 'No Winner',
      rewardStars: STARS_GAME_WIN_REWARD_,
      postedAt: now
    });
    return { changed: true, rewarded: 0, status: 'No Winner' };
  }

  const winnerScore = candidates[0];
  const fallbackSession = winnerScore.sessions[0] || {};
  const group = StarsGame_groupPublicById_(winnerScore.groupId, fallbackSession.groupName);
  const eligible = StarsGame_eligibleParticipants_(
    winnerScore.sessions,
    context.finalDate,
    context.requiredParticipationDays
  );
  const reference = StarsGame_rewardReference_(context.key, group);
  const existingRewards = {};

  (Stars_readLedger_() || []).forEach(function (entry) {
    const code = String(entry.activityCode || '').trim().toUpperCase();
    const ref = String(entry.reference || '').trim().toUpperCase();
    const email = String(entry.userEmail || '').trim().toLowerCase();
    if (code === STARS_GAME_REWARD_CODE_ && ref === reference.toUpperCase() && email) {
      existingRewards[email] = true;
    }
  });

  let rewarded = 0;
  eligible.forEach(function (participant) {
    if (existingRewards[participant.email]) return;
    Stars_appendLedger_({
      id: Utilities.getUuid(),
      timestamp: now,
      userEmail: participant.email,
      userName: participant.name,
      activityCode: STARS_GAME_REWARD_CODE_,
      activityLabel: 'Galaxy Signal Relay Winner',
      subtype: 'Winning group: ' + group.name,
      stars: STARS_GAME_WIN_REWARD_,
      reference: reference,
      proofURL: '',
      status: 'Approved',
      approverEmail: 'system',
      approvalNote: 'Automatic weekly game reward',
      approvedAt: now,
      catalogCode: '',
      qty: 0
    });
    existingRewards[participant.email] = true;
    rewarded++;
  });

  StarsGame_writeWinner_({
    weekKey: context.key,
    title: STARS_GAME_TITLE_,
    groupId: group.id,
    groupName: group.name,
    groupCode: group.code,
    groupColor: group.color,
    groupIcon: group.icon,
    finalAnswer: winnerScore.finalOutcome.correctCode,
    missionPoints: winnerScore.missionPoints,
    participationRate: winnerScore.participationRate,
    participantEmails: eligible.map(function (participant) { return participant.email; }),
    participantNames: eligible.map(function (participant) { return participant.name; }),
    rewardStars: STARS_GAME_WIN_REWARD_,
    rewardedCount: eligible.length,
    status: 'Winner',
    finalCompletedAt: winnerScore.finalOutcome.correctCompletedAt || winnerScore.finalOutcome.completedAt,
    postedAt: now
  });

  return { changed: true, rewarded: rewarded, status: 'Winner', groupId: group.id };
}

function StarsGame_finalizePendingWeeks_(nowValue) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  StarsGame_ensureSheets_();
  const initialSessions = StarsGame_readSessions_();
  const weekKeys = Array.from(new Set(initialSessions.map(function (session) {
    return session.weekKey;
  }).filter(Boolean))).filter(function (weekKey) {
    try { return now > StarsGame_contextForWeekKey_(weekKey, now).closesAt; }
    catch (_) { return false; }
  });
  if (!weekKeys.length) return { changed: false, rewarded: 0 };

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  let changed = false;
  let rewarded = 0;
  try {
    const sessions = StarsGame_readSessions_();
    const finalized = {};
    StarsGame_readWinners_().forEach(function (winner) { finalized[winner.weekKey] = true; });

    weekKeys.sort().forEach(function (weekKey) {
      if (finalized[weekKey]) return;
      const result = StarsGame_finalizeWeekUnlocked_(weekKey, now, sessions);
      changed = changed || !!result.changed;
      rewarded += Number(result.rewarded || 0);
      finalized[weekKey] = true;
    });

    if (rewarded > 0) {
      _invalidateLedgerCache_();
      Stars_recalcBalances_();
    }
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
  return { changed: changed, rewarded: rewarded };
}

function StarsGame_clientWinners_() {
  return StarsGame_readWinners_()
    .filter(function (winner) { return winner.status === 'Winner' && winner.groupId; })
    .sort(function (a, b) {
      return (+new Date(b.postedAt || 0)) - (+new Date(a.postedAt || 0));
    })
    .slice(0, 20)
    .map(function (winner) {
      return {
        weekKey: winner.weekKey,
        title: winner.title,
        group: {
          id: winner.groupId,
          name: winner.groupName,
          code: winner.groupCode,
          color: winner.groupColor || '#2563EB',
          icon: winner.groupIcon || 'fa-people-group'
        },
        finalAnswer: winner.finalAnswer,
        missionPoints: winner.missionPoints,
        participationRate: winner.participationRate,
        participantNames: Array.isArray(winner.participantNames) ? winner.participantNames : [],
        rewardStars: winner.rewardStars,
        rewardedCount: winner.rewardedCount,
        finalCompletedAt: Stars_toIso_(winner.finalCompletedAt),
        postedAt: Stars_toIso_(winner.postedAt)
      };
    });
}

function StarsGame_dashboardForViewer_(viewer, nowValue) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  const todayKey = StarsGame_dateKey_(now);
  const context = StarsGame_weekContext_(now);
  const group = StarsGroups_publicForEmail_(viewer.email);
  const winners = StarsGame_clientWinners_();
  const weekClient = {
    key: context.key,
    title: context.title,
    gameVersion: context.gameVersion,
    categoryRotationStarts: STARS_GAME_CATEGORY_ROTATION_START_WEEK_,
    startDate: context.startDate,
    endDate: context.endDate,
    finalDate: context.finalDate,
    status: context.status,
    closesAt: Stars_toIso_(context.closesAt),
    requiredParticipationDays: context.requiredParticipationDays,
    rewardStars: STARS_GAME_WIN_REWARD_
  };

  if (!group) {
    return {
      serverNow: Stars_toIso_(now),
      week: weekClient,
      viewer: { email: viewer.email, name: viewer.name, group: null },
      today: { date: todayKey, state: 'Unassigned', playable: false },
      team: null,
      journey: context.days.map(function (day) {
        const mission = StarsGame_missionForDate_(context.key, day.date, day.finale);
        return {
          date: day.date,
          label: day.label,
          playable: day.playable,
          finale: day.finale,
          category: mission.category,
          status: day.playable ? 'Locked' : 'Truce'
        };
      }),
      winners: winners
    };
  }

  const roster = StarsGame_groupRoster_(group.id, viewer);
  const rosterSize = Math.max(1, roster.length);
  const sessions = StarsGame_readSessions_().filter(function (session) {
    return session.weekKey === context.key && session.groupId === group.id;
  });
  const viewerSessions = sessions.filter(function (session) {
    return session.userEmail === String(viewer.email || '').toLowerCase();
  });
  const todayDay = context.days.find(function (day) { return day.date === todayKey; }) || null;
  const todaySession = viewerSessions.find(function (session) { return session.gameDate === todayKey; }) || null;
  const todayMission = todayDay
    ? StarsGame_missionForDate_(context.key, todayDay.date, todayDay.finale)
    : null;
  const todayGroupSessions = sessions.filter(function (session) { return session.gameDate === todayKey; });
  const todayOutcome = todayMission
    ? StarsGame_dailyOutcome_(todayGroupSessions, todayMission, rosterSize)
    : null;

  let todayState = 'Closed';
  if (todayDay && !todayDay.playable) todayState = 'Truce';
  else if (todayDay && context.status === 'Active') {
    if (todaySession && String(todaySession.status || '').toLowerCase() === 'submitted') todayState = 'Submitted';
    else if (todaySession && now >= new Date(todaySession.expiresAt || 0)) todayState = 'Expired';
    else if (todaySession) todayState = 'Active';
    else todayState = 'Ready';
  }

  const journey = context.days.map(function (day) {
    const mission = StarsGame_missionForDate_(context.key, day.date, day.finale);
    const daySessions = sessions.filter(function (session) { return session.gameDate === day.date; });
    const outcome = StarsGame_dailyOutcome_(daySessions, mission, rosterSize);
    const revealed = context.status === 'Closed' || day.date < todayKey;
    let status = 'Upcoming';
    if (!day.playable) status = 'Truce';
    else if (revealed) status = outcome.correct ? 'Correct' : (outcome.complete ? 'Incorrect' : 'Missed');
    else if (day.date === todayKey) status = outcome.complete ? 'Transmitted' : (outcome.participantCount ? 'In Progress' : 'Open');

    return {
      date: day.date,
      label: day.label,
      playable: day.playable,
      finale: day.finale,
      category: mission.category,
      status: status,
      participantCount: outcome.participantCount,
      participationRate: outcome.participationRate,
      missionPoints: revealed ? outcome.missionPoints : null,
      teamCode: outcome.teamCode,
      correctCode: revealed ? outcome.correctCode : '',
      correct: revealed ? outcome.correct : null
    };
  });

  const submittedViewerDates = {};
  viewerSessions.forEach(function (session) {
    if (String(session.status || '').toLowerCase() === 'submitted') submittedViewerDates[session.gameDate] = true;
  });
  const participatedDays = Object.keys(submittedViewerDates).length;
  const eligibleForReward = participatedDays >= context.requiredParticipationDays &&
    (!context.finalDate || !!submittedViewerDates[context.finalDate]);
  const revealedPoints = journey.reduce(function (sum, day) {
    return sum + (day.missionPoints == null ? 0 : Number(day.missionPoints || 0));
  }, 0);
  const sessionAnswers = todaySession ? StarsGame_answerMap_(todaySession.answers) : {};
  const assignedIndexes = todaySession && Array.isArray(todaySession.fragmentIndexes)
    ? todaySession.fragmentIndexes.map(Number)
    : [];

  return {
    serverNow: Stars_toIso_(now),
    week: weekClient,
    viewer: {
      email: viewer.email,
      name: viewer.name,
      group: group,
      participatedDays: participatedDays,
      eligibleForReward: eligibleForReward
    },
    today: {
      date: todayKey,
      label: todayDay ? todayDay.label : '',
      state: todayState,
      playable: !!(todayDay && todayDay.playable && context.status === 'Active'),
      finale: !!(todayDay && todayDay.finale),
      calendarName: todayDay && todayDay.calendar ? todayDay.calendar.name : '',
      durationSeconds: STARS_GAME_DURATION_MS_ / 1000,
      remainingSeconds: todaySession
        ? Math.max(0, Math.floor((+new Date(todaySession.expiresAt || 0) - +now) / 1000))
        : STARS_GAME_DURATION_MS_ / 1000,
      session: todaySession ? {
        id: todaySession.sessionId,
        startedAt: Stars_toIso_(todaySession.startedAt),
        expiresAt: Stars_toIso_(todaySession.expiresAt),
        submittedAt: Stars_toIso_(todaySession.submittedAt),
        answers: sessionAnswers
      } : null,
      mission: todayMission ? {
        title: todayMission.title,
        version: todayMission.version,
        category: todayMission.category,
        fragmentCount: todayMission.fragments.length,
        assignedFragments: assignedIndexes.map(function (index) {
          return todayMission.fragments[index] ? StarsGame_publicFragment_(todayMission.fragments[index]) : null;
        }).filter(Boolean)
      } : null
    },
    team: {
      group: group,
      rosterSize: rosterSize,
      missionPoints: revealedPoints,
      maxMissionPoints: context.playableDays.length * 30,
      participantCountToday: todayOutcome ? todayOutcome.participantCount : 0,
      participationRateToday: todayOutcome ? todayOutcome.participationRate : 0,
      teamCodeToday: todayOutcome ? todayOutcome.teamCode : '----',
      fragments: todayOutcome ? todayOutcome.fragments.map(function (fragment) {
        return {
          index: fragment.index,
          transmitted: fragment.transmitted,
          consensus: fragment.consensus
        };
      }) : [],
      participantsToday: roster.map(function (member) {
        const session = todayGroupSessions.find(function (item) { return item.userEmail === member.email; }) || null;
        let status = 'Waiting';
        if (session && String(session.status || '').toLowerCase() === 'submitted') status = 'Submitted';
        else if (session && now >= new Date(session.expiresAt || 0)) status = 'Expired';
        else if (session) status = 'Playing';
        return { email: member.email, name: member.name, status: status };
      })
    },
    journey: journey,
    winners: winners
  };
}

function StarsGame_dashboardBundleForViewer_(viewer, nowValue) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  const dashboard = StarsGame_dashboardForViewer_(viewer, now);
  dashboard.snake = SnakeGame_dashboardForViewer_(viewer, now);
  return dashboard;
}

function starsGameGetDashboard() {
  const viewer = requireSignedIn_();
  const now = new Date();
  const finalized = StarsGame_finalizePendingWeeks_(now);
  const dashboard = StarsGame_dashboardBundleForViewer_(viewer, now);
  dashboard.rewardsIssued = Number(finalized.rewarded || 0);
  return dashboard;
}

function starsGameStart() {
  const viewer = requireSignedIn_();
  const now = new Date();
  const context = StarsGame_weekContext_(now);
  const todayKey = StarsGame_dateKey_(now);
  const day = context.days.find(function (item) { return item.date === todayKey; }) || null;
  const group = StarsGroups_publicForEmail_(viewer.email);
  if (!group) throw new Error('Ask an administrator to assign your account to a group first.');
  if (context.status !== 'Active' || !day || !day.playable) {
    throw new Error('Today\'s game mission is closed.');
  }

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const existing = StarsGame_readSessions_().find(function (session) {
      return session.gameDate === todayKey && session.userEmail === String(viewer.email || '').toLowerCase();
    });
    if (!existing) {
      const roster = StarsGame_groupRoster_(group.id, viewer);
      const memberIndex = Math.max(0, roster.findIndex(function (member) {
        return member.email === String(viewer.email || '').toLowerCase();
      }));
      StarsGame_writeSession_({
        sessionId: Utilities.getUuid(),
        weekKey: context.key,
        gameDate: todayKey,
        dayIndex: day.index,
        userEmail: String(viewer.email || '').toLowerCase(),
        userName: String(viewer.name || '').trim() || prettifyFromEmail_(viewer.email),
        groupId: group.id,
        groupName: group.name,
        rosterSize: Math.max(1, roster.length),
        startedAt: now,
        expiresAt: new Date(+now + STARS_GAME_DURATION_MS_),
        submittedAt: '',
        fragmentIndexes: StarsGame_fragmentIndexesForMember_(memberIndex, roster.length, STARS_GAME_FRAGMENT_COUNT_),
        answers: {},
        status: 'Started'
      });
    }
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
  return StarsGame_dashboardBundleForViewer_(viewer, new Date());
}

function starsGameSubmit(payload) {
  const viewer = requireSignedIn_();
  const now = new Date();
  const todayKey = StarsGame_dateKey_(now);
  const group = StarsGroups_publicForEmail_(viewer.email);
  if (!group) throw new Error('Your account is not assigned to a group.');

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const session = StarsGame_readSessions_().find(function (item) {
      return item.gameDate === todayKey && item.userEmail === String(viewer.email || '').toLowerCase();
    });
    if (!session) throw new Error('Start today\'s mission before transmitting answers.');
    if (session.groupId !== group.id) throw new Error('Your group assignment changed during this mission.');
    if (String(session.status || '').toLowerCase() === 'submitted') {
      return StarsGame_dashboardBundleForViewer_(viewer, now);
    }
    if (now >= new Date(session.expiresAt || 0)) throw new Error('Your 10-minute mission window has ended.');

    const context = StarsGame_contextForWeekKey_(session.weekKey, now);
    const day = context.days.find(function (item) { return item.date === session.gameDate; });
    const mission = StarsGame_missionForDate_(context.key, session.gameDate, !!(day && day.finale));
    const incoming = StarsGame_answerMap_(payload && payload.answers);
    const expected = Array.isArray(session.fragmentIndexes) ? session.fragmentIndexes.map(Number) : [];
    const answers = {};

    expected.forEach(function (index) {
      const option = String(incoming[index] || incoming[String(index)] || '').trim().toUpperCase();
      const fragment = mission.fragments[index];
      const valid = fragment && fragment.options.some(function (item) { return item.key === option; });
      if (!valid) throw new Error('Answer every assigned signal before transmitting.');
      answers[index] = option;
    });
    if (!expected.length) throw new Error('No signal fragments were assigned to this session.');

    session.answers = answers;
    session.submittedAt = now;
    session.status = 'Submitted';
    StarsGame_writeSession_(session, session._rowIndex);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
  return StarsGame_dashboardBundleForViewer_(viewer, new Date());
}
