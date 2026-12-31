/**
 * ConcursoFlow — Frontend integrado à API REST (JWT + Refresh Cookie HttpOnly + Neon PostgreSQL)
 */
const API_BASE = '/api';

let accessToken = null;
let currentUser = null;
let authMode = 'login';
let currentScreen = 'login';
let historyStack = [];

let state = {
  exams: [],
  subjects: [],
  topics: [],
  notes: [],
  feedbacks: [],
};

let activeExamId = null;
let activeSubjectId = null;
let activeNoteId = null;
let modalSelectedNoteId = null;

function on(id, event, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(event, handler);
}

async function apiFetch(path, options = {}, retry = true) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiFetch(path, options, false);
    }
    accessToken = null;
    currentUser = null;
    navigateTo('login', { pushHistory: false });
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Erro na requisição.');
  }
  return data;
}

async function tryRefreshSession() {
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    });
    if (!res.ok) return false;
    const data = await res.json();
    accessToken = data.accessToken;
    const me = await apiFetch('/auth/me', {}, false);
    currentUser = me.user;
    return true;
  } catch {
    return false;
  }
}

function showToast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('opacity-0', '-translate-y-2');
  el.classList.add('opacity-100', 'translate-y-0');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.classList.remove('opacity-100', 'translate-y-0');
    el.classList.add('opacity-0', '-translate-y-2');
  }, 2400);
}

function formatDateBR(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function calcWeeksRemaining(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.ceil((target - today) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'Prova realizada';
  if (diffDays === 0) return 'Prova hoje!';
  const weeks = Math.ceil(diffDays / 7);
  return weeks === 1 ? 'Falta 1 semana' : `Faltam ${weeks} semanas`;
}

function calcExamProgress(examId) {
  const subjectIds = state.subjects.filter((s) => s.examId === examId).map((s) => s.id);
  const topics = state.topics.filter((t) => subjectIds.includes(t.subjectId));
  const total = topics.length;
  const studied = topics.filter((t) => t.studied).length;
  const percent = total === 0 ? 0 : Math.round((studied / total) * 100);
  return { total, studied, percent };
}

function escapeHTML(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function syncAllData() {
  const [examsData, notesData, fbData] = await Promise.all([
    apiFetch('/exams'),
    apiFetch('/notes'),
    apiFetch('/account/feedback'),
  ]);
  state.exams = examsData.exams || [];
  state.subjects = examsData.subjects || [];
  state.topics = examsData.topics || [];
  state.notes = notesData.notes || [];
  state.feedbacks = fbData.feedbacks || [];
}

function navigateTo(screen, { pushHistory = true, examId = null, subjectId = null } = {}) {
  if (examId) activeExamId = examId;
  if (subjectId) activeSubjectId = subjectId;

  if (pushHistory && currentScreen !== 'login' && currentScreen !== screen) {
    historyStack.push({ screen: currentScreen, examId: activeExamId, subjectId: activeSubjectId });
  }
  currentScreen = screen;

  for (const id of ['login', 'home', 'exam', 'subject', 'report', 'notes', 'settings']) {
    document.getElementById(`screen-${id}`)?.classList.toggle('hidden', screen !== id);
  }
  document.getElementById('bottom-nav')?.classList.toggle('hidden', screen === 'login');

  document.querySelectorAll('#bottom-nav .nav-btn').forEach((btn) => {
    const active = btn.getAttribute('data-nav') === screen;
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('bg-white/10', active);
  });

  if (screen === 'home') renderHome();
  if (screen === 'exam') renderExam();
  if (screen === 'subject') renderSubject();
  if (screen === 'report') renderReport();
  if (screen === 'notes') renderNotesScreen();
  if (screen === 'settings') renderSettings();

  const container = document.getElementById('screen-container');
  if (container) container.scrollTop = 0;
}

function goBack() {
  if (historyStack.length > 0) {
    const prev = historyStack.pop();
    navigateTo(prev.screen, { pushHistory: false, examId: prev.examId, subjectId: prev.subjectId });
  } else {
    navigateTo('home', { pushHistory: false });
  }
}

function setAuthMode(mode) {
  authMode = mode;
  const isRegister = mode === 'register';
  const heading = document.getElementById('auth-heading');
  const subtitle = document.getElementById('auth-subtitle');
  const submitBtn = document.getElementById('auth-submit-btn');
  const toggleBtn = document.getElementById('auth-toggle-mode');
  const errEl = document.getElementById('auth-error');

  if (heading) heading.textContent = isRegister ? 'Criar conta' : 'Entrar';
  if (subtitle) {
    subtitle.textContent = isRegister
      ? 'Cadastre-se para salvar seus concursos no Neon.'
      : 'Acesse seu plano de estudos para concursos.';
  }
  if (submitBtn) submitBtn.textContent = isRegister ? 'Criar conta' : 'Entrar';
  if (toggleBtn) {
    toggleBtn.innerHTML = isRegister
      ? 'Já tem conta? <span class="text-white font-semibold underline underline-offset-4">Entrar</span>'
      : 'Não tem conta? <span class="text-white font-semibold underline underline-offset-4">Criar conta</span>';
  }
  if (errEl) errEl.textContent = '';
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const username = document.getElementById('auth-username')?.value.trim().toLowerCase() || '';
  const password = document.getElementById('auth-password')?.value || '';
  const errEl = document.getElementById('auth-error');
  if (errEl) errEl.textContent = '';

  try {
    const endpoint = authMode === 'register' ? '/auth/register' : '/auth/login';
    const data = await apiFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    accessToken = data.accessToken;
    currentUser = data.user;
    historyStack = [];
    await syncAllData();
    showToast(authMode === 'register' ? 'Conta criada!' : 'Bem-vindo!');
    navigateTo('home', { pushHistory: false });
  } catch (err) {
    if (errEl) errEl.textContent = err.message;
  }
}

function renderHome() {
  if (!currentUser) return;
  const streakEl = document.getElementById('streak-count');
  if (streakEl) streakEl.textContent = currentUser.streakDays || 0;

  const exams = [...state.exams].sort((a, b) => String(a.examDate).localeCompare(String(b.examDate)));
  const countLabel = document.getElementById('exams-count-label');
  if (countLabel) {
    countLabel.textContent = exams.length === 1 ? '1 concurso' : `${exams.length} concursos`;
  }

  const listEl = document.getElementById('exams-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  if (exams.length === 0) {
    listEl.innerHTML = `
      <div class="p-6 rounded-2xl bg-surface border border-dashed border-zinc-700 text-center text-sm text-zinc-400">
        Nenhum concurso cadastrado ainda. Clique em <strong class="text-white">Adicionar novo concurso</strong> acima.
      </div>`;
    return;
  }

  exams.forEach((exam) => {
    const progress = calcExamProgress(exam.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      'w-full p-4 rounded-2xl bg-surface hover:bg-elevated border border-hairline text-left transition active:scale-[0.99] flex items-center justify-between gap-3';
    btn.innerHTML = `
      <div class="min-w-0 space-y-1">
        <div class="font-bold text-base text-white truncate">${escapeHTML(exam.title)}</div>
        <div class="text-xs text-zinc-400 flex flex-wrap items-center gap-2">
          <span>Prova: ${formatDateBR(exam.examDate)}</span>
          <span>•</span>
          <span class="text-zinc-200">${calcWeeksRemaining(exam.examDate)}</span>
        </div>
      </div>
      <div class="flex items-center gap-2.5 shrink-0">
        <span class="text-xs font-semibold px-2.5 py-1 rounded-full bg-zinc-900 border border-hairline text-emerald-400 tabular-nums">${progress.percent}%</span>
        <span class="text-zinc-400 text-lg">→</span>
      </div>`;
    btn.addEventListener('click', () => navigateTo('exam', { pushHistory: true, examId: exam.id }));
    listEl.appendChild(btn);
  });
}

function renderExam() {
  const exam = state.exams.find((e) => e.id === activeExamId);
  if (!exam) return navigateTo('home', { pushHistory: false });

  const titleEl = document.getElementById('exam-title');
  const dateEl = document.getElementById('exam-date-label');
  const weeksEl = document.getElementById('exam-weeks-label');
  if (titleEl) titleEl.textContent = exam.title;
  if (dateEl) dateEl.textContent = `Prova: ${formatDateBR(exam.examDate)}`;
  if (weeksEl) weeksEl.textContent = calcWeeksRemaining(exam.examDate);

  const progress = calcExamProgress(exam.id);
  const progressText = document.getElementById('exam-progress-text');
  const progressBar = document.getElementById('exam-progress-bar');
  const progressDetail = document.getElementById('exam-progress-detail');
  if (progressText) progressText.textContent = `${progress.percent}%`;
  if (progressBar) progressBar.style.width = `${progress.percent}%`;
  if (progressDetail) progressDetail.textContent = `${progress.studied} de ${progress.total} conteúdos estudados`;

  const subjects = state.subjects.filter((s) => s.examId === exam.id);
  const listEl = document.getElementById('subjects-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  if (subjects.length === 0) {
    listEl.innerHTML = `<div class="p-5 rounded-2xl bg-surface border border-dashed border-zinc-700 text-center text-sm text-zinc-400">Nenhuma matéria cadastrada.</div>`;
    return;
  }

  subjects.forEach((subject) => {
    const topics = state.topics.filter((t) => t.subjectId === subject.id);
    const studiedCount = topics.filter((t) => t.studied).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      'w-full p-4 rounded-2xl bg-surface hover:bg-elevated border border-hairline text-left transition active:scale-[0.99] flex items-center justify-between gap-3';
    btn.innerHTML = `
      <div class="min-w-0">
        <div class="font-semibold text-sm text-white truncate">${escapeHTML(subject.name)}</div>
        <div class="text-xs text-zinc-400 mt-0.5">${studiedCount}/${topics.length} conteúdos estudados</div>
      </div>
      <span class="text-zinc-400 text-lg">→</span>`;
    btn.addEventListener('click', () =>
      navigateTo('subject', { pushHistory: true, examId: exam.id, subjectId: subject.id })
    );
    listEl.appendChild(btn);
  });
}

function renderSubject() {
  const subject = state.subjects.find((s) => s.id === activeSubjectId);
  if (!subject) return navigateTo('exam', { pushHistory: false, examId: activeExamId });
  const exam = state.exams.find((e) => e.id === subject.examId);

  const breadcrumbEl = document.getElementById('subject-exam-breadcrumb');
  const titleEl = document.getElementById('subject-title');
  if (breadcrumbEl) breadcrumbEl.textContent = exam ? exam.title : '';
  if (titleEl) titleEl.textContent = subject.name;

  const topics = state.topics.filter((t) => t.subjectId === subject.id);
  const listEl = document.getElementById('topics-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  if (topics.length === 0) {
    listEl.innerHTML = `<div class="p-5 rounded-2xl bg-surface border border-dashed border-zinc-700 text-center text-sm text-zinc-400">Nenhum conteúdo cadastrado.</div>`;
    return;
  }

  topics.forEach((topic) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `w-full px-4 py-3.5 rounded-2xl text-left transition active:scale-[0.99] flex items-center justify-between gap-3 ${
      topic.studied ? 'topic-studied' : 'topic-unstudied'
    }`;
    btn.innerHTML = `
      <span class="text-sm font-medium leading-snug">${escapeHTML(topic.title)}</span>
      <span class="text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
        topic.studied
          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50'
          : 'bg-red-500/20 text-red-200 border border-red-500/40'
      }">${topic.studied ? 'Estudado' : 'Pendente'}</span>`;

    btn.addEventListener('click', async () => {
      try {
        const res = await apiFetch(`/exams/topics/${topic.id}/toggle`, { method: 'PATCH' });
        const idx = state.topics.findIndex((t) => t.id === topic.id);
        if (idx >= 0) state.topics[idx] = res.topic;
        if (res.streakUpdated && res.user && currentUser) {
          currentUser.streakDays = res.user.streakDays;
          currentUser.bestStreak = res.user.bestStreak;
          showToast(`Conteúdo concluído! Fogo: ${currentUser.streakDays} dias 🔥`);
        } else {
          showToast(res.topic.studied ? 'Marcado como estudado!' : 'Marcado como pendente.');
        }
        renderSubject();
      } catch (err) {
        showToast(err.message);
      }
    });
    listEl.appendChild(btn);
  });
}

function renderReport() {
  if (!currentUser) return;
  const streak = currentUser.streakDays || 0;
  const bestStreak = Math.max(currentUser.bestStreak || 0, streak);
  const streakEl = document.getElementById('report-streak');
  const bestEl = document.getElementById('report-best-streak');
  if (streakEl) streakEl.textContent = streak;
  if (bestEl) bestEl.textContent = `${bestStreak} ${bestStreak === 1 ? 'dia' : 'dias'}`;

  const statsMap = new Map();
  state.subjects.forEach((sub) => {
    const exam = state.exams.find((e) => e.id === sub.examId);
    statsMap.set(sub.id, { id: sub.id, name: sub.name, examTitle: exam ? exam.title : '', hours: 0, questions: 0 });
  });
  state.notes.forEach((n) => {
    if (!n.subjectId || !statsMap.has(n.subjectId)) return;
    const entry = statsMap.get(n.subjectId);
    entry.hours += Number(n.hours) || 0;
    entry.questions += Number(n.questions) || 0;
  });

  const ranked = Array.from(statsMap.values()).sort((a, b) => b.hours - a.hours || b.questions - a.questions);
  const totalHours = ranked.reduce((acc, i) => acc + i.hours, 0);
  const totalQuestions = ranked.reduce((acc, i) => acc + i.questions, 0);
  const totalsEl = document.getElementById('report-totals');
  if (totalsEl) totalsEl.textContent = `${totalHours}h • ${totalQuestions} questões`;

  const listEl = document.getElementById('report-subjects-list');
  if (!listEl) return;
  listEl.innerHTML = '';
  ranked.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'p-4 rounded-2xl bg-surface border border-hairline flex items-center justify-between gap-3';
    card.innerHTML = `
      <div class="min-w-0">
        <div class="text-xs text-zinc-500 font-semibold">#${idx + 1} • ${escapeHTML(item.examTitle)}</div>
        <div class="text-sm font-bold text-white truncate mt-0.5">${escapeHTML(item.name)}</div>
      </div>
      <div class="text-right shrink-0">
        <div class="text-sm font-extrabold text-emerald-400 tabular-nums">${item.hours}h</div>
        <div class="text-xs text-zinc-400 tabular-nums">${item.questions} questões</div>
      </div>`;
    listEl.appendChild(card);
  });
}

function renderNotesScreen() {
  const exams = [...state.exams].sort((a, b) => String(a.examDate).localeCompare(String(b.examDate)));
  const examSelect = document.getElementById('notes-exam-select');
  const subjectSelect = document.getElementById('notes-subject-select');
  if (!examSelect || !subjectSelect) return;

  examSelect.innerHTML = '';
  if (!exams.length) {
    examSelect.innerHTML = '<option value="">Sem concursos</option>';
    subjectSelect.innerHTML = '<option value="">Sem matérias</option>';
    return;
  }
  exams.forEach((ex) => {
    const opt = document.createElement('option');
    opt.value = ex.id;
    opt.textContent = ex.title;
    examSelect.appendChild(opt);
  });
  if (!exams.some((e) => e.id === activeExamId)) activeExamId = exams[0].id;
  examSelect.value = activeExamId;
  populateNoteSubjects(activeExamId);
  syncNoteEditorFields();
}

function populateNoteSubjects(examId) {
  const subjectSelect = document.getElementById('notes-subject-select');
  if (!subjectSelect) return;
  const subjects = state.subjects.filter((s) => s.examId === examId);
  subjectSelect.innerHTML = '';
  if (!subjects.length) {
    subjectSelect.innerHTML = '<option value="">Sem matérias</option>';
    activeSubjectId = null;
    return;
  }
  subjects.forEach((sub) => {
    const opt = document.createElement('option');
    opt.value = sub.id;
    opt.textContent = sub.name;
    subjectSelect.appendChild(opt);
  });
  if (!subjects.some((s) => s.id === activeSubjectId)) activeSubjectId = subjects[0].id;
  subjectSelect.value = activeSubjectId;
}

function syncNoteEditorFields() {
  const hoursInput = document.getElementById('notes-hours-input');
  const questionsInput = document.getElementById('notes-questions-input');
  const textarea = document.getElementById('notes-content-textarea');
  const badge = document.getElementById('notes-editing-badge');
  const deleteBtn = document.getElementById('btn-delete-note');

  const note = state.notes.find((n) => n.id === activeNoteId);
  if (note) {
    if (hoursInput) hoursInput.value = note.hours ?? 0;
    if (questionsInput) questionsInput.value = note.questions ?? 0;
    if (textarea) textarea.value = note.content || '';
    if (badge) badge.textContent = 'Editando nota';
    if (deleteBtn) deleteBtn.disabled = false;
  } else {
    if (hoursInput) hoursInput.value = '';
    if (questionsInput) questionsInput.value = '';
    if (textarea) textarea.value = '';
    if (badge) badge.textContent = 'Nova nota';
    if (deleteBtn) deleteBtn.disabled = true;
  }
}

function extractLinks(text) {
  const matches = String(text || '').match(/https?:\/\/[^\s]+/gi);
  return matches ? Array.from(new Set(matches)) : [];
}

function openNoteSearchModal() {
  const examSel = document.getElementById('search-exam-select');
  if (!examSel) return;
  examSel.innerHTML = '<option value="all">Todos os concursos</option>';
  state.exams.forEach((ex) => {
    const opt = document.createElement('option');
    opt.value = ex.id;
    opt.textContent = ex.title;
    examSel.appendChild(opt);
  });
  examSel.value = activeExamId && state.exams.some((e) => e.id === activeExamId) ? activeExamId : 'all';
  populateSearchSubjects();
  renderNoteSearchResults();
  document.getElementById('note-detail-panel')?.classList.add('hidden');
  document.getElementById('note-search-modal')?.classList.remove('hidden');
}

function populateSearchSubjects() {
  const examId = document.getElementById('search-exam-select')?.value || 'all';
  const subSel = document.getElementById('search-subject-select');
  if (!subSel) return;
  const subjects = examId === 'all' ? state.subjects : state.subjects.filter((s) => s.examId === examId);
  subSel.innerHTML = '<option value="all">Todas as matérias</option>';
  subjects.forEach((sub) => {
    const opt = document.createElement('option');
    opt.value = sub.id;
    opt.textContent = sub.name;
    subSel.appendChild(opt);
  });
}

function renderNoteSearchResults() {
  const examId = document.getElementById('search-exam-select')?.value || 'all';
  const subjectId = document.getElementById('search-subject-select')?.value || 'all';
  const filtered = state.notes.filter((n) => {
    if (examId !== 'all' && n.examId !== examId) return false;
    if (subjectId !== 'all' && n.subjectId !== subjectId) return false;
    return true;
  });

  const container = document.getElementById('note-search-results');
  if (!container) return;
  container.innerHTML = '';
  if (!filtered.length) {
    container.innerHTML = '<p class="text-xs text-zinc-500 text-center py-4">Nenhuma nota encontrada.</p>';
    return;
  }

  filtered.forEach((note) => {
    const exam = state.exams.find((e) => e.id === note.examId);
    const subject = state.subjects.find((s) => s.id === note.subjectId);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'w-full p-3 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-hairline text-left space-y-1 transition';
    btn.innerHTML = `
      <div class="text-[11px] text-zinc-400 font-semibold">${escapeHTML(exam ? exam.title : 'Concurso')} • ${escapeHTML(subject ? subject.name : 'Matéria')}</div>
      <div class="text-xs text-zinc-100 line-clamp-2">${escapeHTML(note.content || '(Sem texto)')}</div>
      <div class="text-[10px] text-emerald-400 tabular-nums">${note.hours || 0}h • ${note.questions || 0} questões</div>`;
    btn.addEventListener('click', () => showNoteDetail(note.id));
    container.appendChild(btn);
  });
}

function showNoteDetail(noteId) {
  const note = state.notes.find((n) => n.id === noteId);
  if (!note) return;
  modalSelectedNoteId = note.id;
  const exam = state.exams.find((e) => e.id === note.examId);
  const subject = state.subjects.find((s) => s.id === note.subjectId);
  const dt = note.updatedAt ? new Date(note.updatedAt).toLocaleString('pt-BR') : '';

  const metaEl = document.getElementById('note-detail-meta');
  const statsEl = document.getElementById('note-detail-stats');
  const textEl = document.getElementById('note-detail-text');
  if (metaEl) metaEl.textContent = `${exam ? exam.title : ''} / ${subject ? subject.name : ''} • ${dt}`;
  if (statsEl) statsEl.textContent = `${note.hours || 0}h • ${note.questions || 0} questões`;
  if (textEl) textEl.textContent = note.content || '(Sem texto)';

  const linksContainer = document.getElementById('note-detail-links');
  if (linksContainer) {
    linksContainer.innerHTML = '';
    extractLinks(note.content).forEach((url) => {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'block text-[11px] text-sky-400 underline truncate';
      a.textContent = url;
      linksContainer.appendChild(a);
    });
  }
  document.getElementById('note-detail-panel')?.classList.remove('hidden');
}

function renderSettings() {
  if (!currentUser) return;
  const userInput = document.getElementById('settings-username-input');
  const wipeInput = document.getElementById('wipe-confirm-input');
  const wipeBtn = document.getElementById('btn-wipe-all-data');
  if (userInput) userInput.value = currentUser.username;
  if (wipeInput) wipeInput.value = '';
  if (wipeBtn) wipeBtn.disabled = true;

  const historyEl = document.getElementById('settings-feedback-history');
  if (!historyEl) return;
  historyEl.innerHTML = '';
  state.feedbacks.slice(0, 3).forEach((f) => {
    const div = document.createElement('div');
    div.className = 'p-2.5 rounded-xl bg-zinc-950 border border-hairline text-[11px] text-zinc-300';
    div.textContent = f.message;
    historyEl.appendChild(div);
  });
}

// Listeners protegidos (não quebram se algum botão for removido do HTML)
on('auth-toggle-mode', 'click', () => setAuthMode(authMode === 'login' ? 'register' : 'login'));
on('auth-form', 'submit', handleAuthSubmit);

on('btn-reset-demo-login', 'click', () =>
  showToast('Use "Criar conta" para registrar seu usuário no Neon.')
);
on('btn-reset-demo', 'click', () =>
  showToast('Use "Apagar tudo" em Configurações para limpar seus dados.')
);

on('btn-logout', 'click', async () => {
  await apiFetch('/auth/logout', { method: 'POST' }).catch(() => {});
  accessToken = null;
  currentUser = null;
  state = { exams: [], subjects: [], topics: [], notes: [], feedbacks: [] };
  historyStack = [];
  setAuthMode('login');
  navigateTo('login', { pushHistory: false });
});

const newExamForm = document.getElementById('new-exam-form');
on('btn-open-new-exam', 'click', () => newExamForm?.classList.toggle('hidden'));
on('btn-cancel-new-exam', 'click', () => {
  newExamForm?.classList.add('hidden');
  newExamForm?.reset();
});
newExamForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = document.getElementById('new-exam-name')?.value.trim() || '';
  const examDate = document.getElementById('new-exam-date')?.value || '';
  if (!title || !examDate) return;
  try {
    const created = await apiFetch('/exams', { method: 'POST', body: JSON.stringify({ title, examDate }) });
    state.exams.push(created);
    newExamForm.reset();
    newExamForm.classList.add('hidden');
    showToast('Concurso adicionado!');
    renderHome();
  } catch (err) {
    showToast(err.message);
  }
});

on('btn-edit-exam', 'click', () => {
  const exam = state.exams.find((e) => e.id === activeExamId);
  if (!exam) return;
  const titleInput = document.getElementById('edit-exam-title');
  const hintEl = document.getElementById('confirm-exam-name-hint');
  const confirmInput = document.getElementById('delete-exam-confirm-input');
  const confirmBtn = document.getElementById('btn-confirm-delete-exam');

  if (titleInput) titleInput.value = exam.title;
  if (hintEl) hintEl.textContent = exam.title;
  if (confirmInput) confirmInput.value = '';
  if (confirmBtn) confirmBtn.disabled = true;
  document.getElementById('exam-modal')?.classList.remove('hidden');
});
on('btn-close-exam-modal', 'click', () => document.getElementById('exam-modal')?.classList.add('hidden'));

on('edit-exam-form', 'submit', async (e) => {
  e.preventDefault();
  const title = document.getElementById('edit-exam-title')?.value.trim() || '';
  if (!title || !activeExamId) return;
  try {
    const updated = await apiFetch(`/exams/${activeExamId}`, { method: 'PATCH', body: JSON.stringify({ title }) });
    const idx = state.exams.findIndex((x) => x.id === activeExamId);
    if (idx >= 0) state.exams[idx] = updated;
    document.getElementById('exam-modal')?.classList.add('hidden');
    showToast('Nome atualizado!');
    renderExam();
  } catch (err) {
    showToast(err.message);
  }
});

const deleteConfirmInput = document.getElementById('delete-exam-confirm-input');
const deleteConfirmBtn = document.getElementById('btn-confirm-delete-exam');
deleteConfirmInput?.addEventListener('input', () => {
  const exam = state.exams.find((x) => x.id === activeExamId);
  if (deleteConfirmBtn) {
    deleteConfirmBtn.disabled = !exam || deleteConfirmInput.value !== exam.title;
  }
});
deleteConfirmBtn?.addEventListener('click', async () => {
  if (!activeExamId) return;
  try {
    await apiFetch(`/exams/${activeExamId}`, { method: 'DELETE' });
    await syncAllData();
    activeExamId = null;
    document.getElementById('exam-modal')?.classList.add('hidden');
    showToast('Concurso excluído.');
    navigateTo('home', { pushHistory: false });
  } catch (err) {
    showToast(err.message);
  }
});

const newSubjectForm = document.getElementById('new-subject-form');
on('btn-open-new-subject', 'click', () => newSubjectForm?.classList.toggle('hidden'));
on('btn-cancel-new-subject', 'click', () => {
  newSubjectForm?.classList.add('hidden');
  newSubjectForm?.reset();
});
newSubjectForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('new-subject-name')?.value.trim() || '';
  if (!name || !activeExamId) return;
  try {
    const created = await apiFetch(`/exams/${activeExamId}/subjects`, { method: 'POST', body: JSON.stringify({ name }) });
    state.subjects.push(created);
    newSubjectForm.reset();
    newSubjectForm.classList.add('hidden');
    showToast('Matéria adicionada!');
    renderExam();
  } catch (err) {
    showToast(err.message);
  }
});

const newTopicForm = document.getElementById('new-topic-form');
on('btn-open-new-topic', 'click', () => newTopicForm?.classList.toggle('hidden'));
on('btn-cancel-new-topic', 'click', () => {
  newTopicForm?.classList.add('hidden');
  newTopicForm?.reset();
});
newTopicForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = document.getElementById('new-topic-name')?.value.trim() || '';
  if (!title || !activeSubjectId) return;
  try {
    const created = await apiFetch(`/exams/subjects/${activeSubjectId}/topics`, {
      method: 'POST',
      body: JSON.stringify({ title }),
    });
    state.topics.push(created);
    newTopicForm.reset();
    newTopicForm.classList.add('hidden');
    showToast('Conteúdo cadastrado!');
    renderSubject();
  } catch (err) {
    showToast(err.message);
  }
});

document.querySelectorAll('#bottom-nav .nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const action = btn.getAttribute('data-nav');
    if (action === 'back') goBack();
    else navigateTo(action, { pushHistory: true });
  });
});

on('notes-exam-select', 'change', (e) => {
  activeExamId = e.target.value || null;
  activeNoteId = null;
  populateNoteSubjects(activeExamId);
  syncNoteEditorFields();
});
on('notes-subject-select', 'change', (e) => {
  activeSubjectId = e.target.value || null;
  activeNoteId = null;
  syncNoteEditorFields();
});
on('btn-new-note', 'click', () => {
  activeNoteId = null;
  syncNoteEditorFields();
  document.getElementById('notes-content-textarea')?.focus();
  showToast('Pronto para criar uma nova nota.');
});

on('btn-save-note', 'click', async () => {
  const examId = document.getElementById('notes-exam-select')?.value || '';
  const subjectId = document.getElementById('notes-subject-select')?.value || '';
  const hours = Math.max(0, Number(document.getElementById('notes-hours-input')?.value) || 0);
  const questions = Math.max(0, parseInt(document.getElementById('notes-questions-input')?.value, 10) || 0);
  const content = document.getElementById('notes-content-textarea')?.value.trim() || '';
  if (!examId || !subjectId) return showToast('Selecione concurso e matéria.');

  try {
    if (activeNoteId) {
      const updated = await apiFetch(`/notes/${activeNoteId}`, {
        method: 'PUT',
        body: JSON.stringify({ examId, subjectId, hours, questions, content }),
      });
      const idx = state.notes.findIndex((n) => n.id === activeNoteId);
      if (idx >= 0) state.notes[idx] = updated;
      activeNoteId = null;
    } else {
      const created = await apiFetch('/notes', {
        method: 'POST',
        body: JSON.stringify({ examId, subjectId, hours, questions, content }),
      });
      state.notes.unshift(created);
    }
    syncNoteEditorFields();
    showToast('Nota salva no Neon!');
  } catch (err) {
    showToast(err.message);
  }
});

on('btn-delete-note', 'click', async () => {
  if (!activeNoteId) return;
  try {
    await apiFetch(`/notes/${activeNoteId}`, { method: 'DELETE' });
    state.notes = state.notes.filter((n) => n.id !== activeNoteId);
    activeNoteId = null;
    syncNoteEditorFields();
    showToast('Nota excluída.');
  } catch (err) {
    showToast(err.message);
  }
});

on('btn-open-note-search', 'click', openNoteSearchModal);
on('btn-close-note-search', 'click', () => document.getElementById('note-search-modal')?.classList.add('hidden'));
on('search-exam-select', 'change', () => {
  populateSearchSubjects();
  renderNoteSearchResults();
});
on('search-subject-select', 'change', renderNoteSearchResults);

on('btn-load-note-editor', 'click', () => {
  const note = state.notes.find((n) => n.id === modalSelectedNoteId);
  if (!note) return;
  activeExamId = note.examId;
  activeSubjectId = note.subjectId;
  activeNoteId = note.id;
  document.getElementById('note-search-modal')?.classList.add('hidden');
  renderNotesScreen();
  showToast('Nota carregada para edição.');
});

on('btn-delete-note-from-modal', 'click', async () => {
  if (!modalSelectedNoteId) return;
  try {
    await apiFetch(`/notes/${modalSelectedNoteId}`, { method: 'DELETE' });
    state.notes = state.notes.filter((n) => n.id !== modalSelectedNoteId);
    if (activeNoteId === modalSelectedNoteId) activeNoteId = null;
    modalSelectedNoteId = null;
    document.getElementById('note-detail-panel')?.classList.add('hidden');
    renderNoteSearchResults();
    syncNoteEditorFields();
    showToast('Nota excluída.');
  } catch (err) {
    showToast(err.message);
  }
});

on('settings-username-form', 'submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('settings-username-input')?.value.trim().toLowerCase() || '';
  try {
    const data = await apiFetch('/account/username', { method: 'PATCH', body: JSON.stringify({ username }) });
    if (currentUser) currentUser.username = data.user.username;
    showToast('Usuário atualizado!');
  } catch (err) {
    showToast(err.message);
  }
});

on('settings-password-form', 'submit', async (e) => {
  e.preventDefault();
  const currentPassword = document.getElementById('settings-current-password')?.value || '';
  const newPassword = document.getElementById('settings-new-password')?.value || '';
  try {
    await apiFetch('/account/password', {
      method: 'PATCH',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    e.target.reset();
    showToast('Senha alterada!');
  } catch (err) {
    showToast(err.message);
  }
});

on('settings-feedback-form', 'submit', async (e) => {
  e.preventDefault();
  const message = document.getElementById('settings-feedback-text')?.value.trim() || '';
  try {
    const data = await apiFetch('/account/feedback', { method: 'POST', body: JSON.stringify({ message }) });
    state.feedbacks.unshift(data.feedback);
    e.target.reset();
    renderSettings();
    showToast('Feedback enviado!');
  } catch (err) {
    showToast(err.message);
  }
});

const wipeInput = document.getElementById('wipe-confirm-input');
const wipeBtn = document.getElementById('btn-wipe-all-data');
wipeInput?.addEventListener('input', () => {
  if (wipeBtn) wipeBtn.disabled = wipeInput.value !== 'Apagar tudo';
});
wipeBtn?.addEventListener('click', async () => {
  if (wipeInput?.value !== 'Apagar tudo') return;
  try {
    await apiFetch('/account/wipe', { method: 'DELETE' });
    state = { exams: [], subjects: [], topics: [], notes: [], feedbacks: state.feedbacks };
    if (currentUser) {
      currentUser.streakDays = 0;
      currentUser.bestStreak = 0;
    }
    activeExamId = null;
    activeSubjectId = null;
    activeNoteId = null;
    renderSettings();
    showToast('Todos os dados foram apagados.');
  } catch (err) {
    showToast(err.message);
  }
});

// Boot: tenta restaurar sessão via refresh cookie HttpOnly
(async () => {
  const ok = await tryRefreshSession();
  if (ok) {
    await syncAllData();
    navigateTo('home', { pushHistory: false });
  } else {
    navigateTo('login', { pushHistory: false });
  }
})();
