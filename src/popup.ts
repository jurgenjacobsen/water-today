// Mark this file as an ES module to avoid collision with other compiled scripts
export {};

// Circumference of the SVG progress ring (r = 50)
const CIRCUMFERENCE = 2 * Math.PI * 50; // ≈ 314.159

// ponytail: Play sound on-demand to keep click and goal feedback simple
function playSound(assetPath: string, volume: number): void {
  const audio = new Audio(chrome.runtime.getURL(assetPath));
  audio.volume = volume;
  audio.play().catch(() => { /* ignore blocked audio */ });
}

function playClickSound(): void {
  playSound('assets/click.mp3', 0.45);
}

function playGoalSound(): void {
  playSound('assets/chime.mp3', 0.75);
}

function wireUiSound(element: HTMLElement | null, eventName: string = 'click'): void {
  element?.addEventListener(eventName, playClickSound);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function getToday(): string {
  return new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
}

async function ensureDailyReset(): Promise<void> {
  const today = getToday();
  const { lastReset = '' } = await chrome.storage.sync.get({ lastReset: '' }) as { lastReset: string };
  if (lastReset !== today) {
    await chrome.storage.sync.set({ intake: 0, lastReset: today });
  }
}

async function loadState(): Promise<{
  intake: number;
  goal: number;
  interval: number;
  notificationsEnabled: boolean;
  soundsEnabled: boolean;
  keepRemindingAfterGoal: boolean;
}> {
  await ensureDailyReset();
  const intakeState = await chrome.storage.sync.get({ intake: 0 }) as { intake: number };
  const sync = await chrome.storage.sync.get({
    goal: 2000,
    interval: 30,
    notificationsEnabled: true,
    soundsEnabled: true,
    keepRemindingAfterGoal: true,
  }) as {
    goal: number;
    interval: number;
    notificationsEnabled: boolean;
    soundsEnabled: boolean;
    keepRemindingAfterGoal: boolean;
  };
  return {
    intake: intakeState.intake,
    goal: sync.goal,
    interval: sync.interval,
    notificationsEnabled: sync.notificationsEnabled,
    soundsEnabled: sync.soundsEnabled,
    keepRemindingAfterGoal: sync.keepRemindingAfterGoal,
  };
}

// ── Rendering ─────────────────────────────────────────────────────────────────

function renderProgress(intake: number, goal: number): void {
  const progressRatio = intake / goal;
  const visualRatio = Math.min(progressRatio, 1);
  const offset = CIRCUMFERENCE * (1 - visualRatio);

  const circle = document.getElementById('progressCircle') as HTMLElement | null;
  if (circle) {
    circle.style.strokeDashoffset = String(offset);
    // Turn blue when goal is met
    circle.style.stroke = progressRatio >= 1 ? '#00838f' : 'url(#waterGrad)';
  }

  const intakeEl = document.getElementById('intakeAmount');
  if (intakeEl) intakeEl.textContent = String(intake);

  const goalEl = document.getElementById('goalText');
  if (goalEl) goalEl.textContent = `/ ${goal} ml`;

  const percentEl = document.getElementById('percentText');
  if (percentEl) percentEl.textContent = `${Math.round(progressRatio * 100)}% of goal`;
}

async function updateNextReminder(): Promise<void> {
  const alarm = await chrome.alarms.get('water-reminder');
  const el = document.getElementById('nextReminder') as HTMLSpanElement | null;
  if (!el) return;
  if (alarm) {
    const msLeft = alarm.scheduledTime - Date.now();
    if (msLeft > 0) {
      // ponytail: use Math.round to account for scheduling overhead, showing < 1 min when close to execution
      const mins = Math.round(msLeft / 60_000);
      el.textContent = mins > 0 ? `Next in ${mins} min` : 'Next in < 1 min';
    } else {
      el.textContent = 'Due now';
    }
  } else {
    el.textContent = '—';
  }
}

// ── Water actions ─────────────────────────────────────────────────────────────

async function addWater(amount: number): Promise<void> {
  const { intake = 0 } = await chrome.storage.sync.get({ intake: 0 }) as { intake: number };
  const newIntake = intake + amount;
  await chrome.storage.sync.set({ intake: newIntake });
  const { goal = 2000, soundsEnabled = true } = await chrome.storage.sync.get({
    goal: 2000,
    soundsEnabled: true,
  }) as { goal: number; soundsEnabled: boolean };
  renderProgress(newIntake, goal);

  if (soundsEnabled && intake < goal && newIntake >= goal) {
    playGoalSound();
    return;
  }

  playClickSound();
}

// ── Init ──────────────────────────────────────────────────────────────────────

async function init(): Promise<void> {
  const intervalInput = document.getElementById('intervalInput') as HTMLInputElement | null;
  const goalInput = document.getElementById('goalInput') as HTMLInputElement | null;
  const notificationsInput = document.getElementById('notificationsEnabled') as HTMLInputElement | null;
  const soundsInput = document.getElementById('soundsEnabled') as HTMLInputElement | null;
  const keepRemindingInput = document.getElementById('keepRemindingAfterGoal') as HTMLInputElement | null;
  const addCustomBtn = document.getElementById('addCustom') as HTMLButtonElement | null;
  const customInput = document.getElementById('customAmount') as HTMLInputElement | null;
  const settingsToggle = document.getElementById('settingsToggle') as HTMLButtonElement | null;
  const settingsPanel = document.getElementById('settingsPanel') as HTMLElement | null;
  const resetBtn = document.getElementById('resetBtn') as HTMLButtonElement | null;

  // ponytail: exit early if DOM elements are missing (e.g. test environment, wrong context, partial load)
  if (
    !intervalInput ||
    !goalInput ||
    !notificationsInput ||
    !soundsInput ||
    !keepRemindingInput ||
    !addCustomBtn ||
    !customInput ||
    !settingsToggle ||
    !settingsPanel ||
    !resetBtn
  ) {
    return;
  }

  const {
    intake,
    goal,
    interval,
    notificationsEnabled,
    soundsEnabled,
    keepRemindingAfterGoal,
  } = await loadState();
  let currentInterval = interval;

  renderProgress(intake, goal);
  await updateNextReminder();

  intervalInput.value = String(interval);
  goalInput.value = String(goal);
  notificationsInput.checked = notificationsEnabled;
  soundsInput.checked = soundsEnabled;
  keepRemindingInput.checked = keepRemindingAfterGoal;

  // ponytail: Auto-save settings when changed to avoid manual Save button boilerplate
  async function saveSettings(): Promise<void> {
    const newInterval = parseInt(intervalInput!.value, 10);
    const newGoal = parseInt(goalInput!.value, 10);
    const newNotificationsEnabled = notificationsInput!.checked;
    const newSoundsEnabled = soundsInput!.checked;
    const newKeepRemindingAfterGoal = keepRemindingInput!.checked;

    if (isNaN(newInterval) || newInterval < 1 || newInterval > 480) return;
    if (isNaN(newGoal) || newGoal < 100 || newGoal > 10000) return;

    await chrome.storage.sync.set({
      interval: newInterval,
      goal: newGoal,
      notificationsEnabled: newNotificationsEnabled,
      soundsEnabled: newSoundsEnabled,
      keepRemindingAfterGoal: newKeepRemindingAfterGoal,
    });

    if (newInterval !== currentInterval) {
      chrome.runtime.sendMessage({ action: 'reschedule', interval: newInterval });
      currentInterval = newInterval;
    }

    const { intake: current = 0 } = await chrome.storage.sync.get({ intake: 0 }) as { intake: number };
    renderProgress(current, newGoal);
    await updateNextReminder();
  }

  intervalInput.addEventListener('change', () => { playClickSound(); saveSettings(); });
  goalInput.addEventListener('change', () => { playClickSound(); saveSettings(); });
  notificationsInput.addEventListener('change', () => { playClickSound(); saveSettings(); });
  soundsInput.addEventListener('change', () => { playClickSound(); saveSettings(); });
  keepRemindingInput.addEventListener('change', () => { playClickSound(); saveSettings(); });

  // Quick-add buttons (uses native CSS :active for feedback)
  document.querySelectorAll<HTMLButtonElement>('.quick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const amount = parseInt(btn.dataset.amount ?? '0', 10);
      addWater(amount);
    });
  });

  // Custom amount
  addCustomBtn.addEventListener('click', () => {
    const val = parseInt(customInput.value, 10);
    if (!isNaN(val) && val > 0 && val <= 5000) {
      addWater(val);
      customInput.value = '';
    }
  });
  customInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addCustomBtn.click();
  });

  // Settings panel toggle
  wireUiSound(settingsToggle);
  settingsToggle.addEventListener('click', () => {
    const isOpen = settingsPanel.classList.toggle('open');
    settingsPanel.setAttribute('aria-hidden', String(!isOpen));
    settingsToggle.classList.toggle('is-open', isOpen);
    settingsToggle.setAttribute('aria-label', isOpen ? 'Close settings' : 'Open settings');
  });

  // Reset today
  resetBtn.addEventListener('click', async () => {
    if (!confirm("Reset today's water intake to 0?")) return;
    await chrome.storage.sync.set({ intake: 0, lastReset: getToday() });
    const { goal: g = 2000 } = await chrome.storage.sync.get({ goal: 2000 }) as { goal: number };
    renderProgress(0, g);
    playClickSound();
  });

  // Refresh countdown every 30 s while popup is open
  setInterval(updateNextReminder, 30_000);
}

// ponytail: check document readyState to make execution robust in all environments
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  void init();
}
