const STORAGE_KEY = "daymark-tasks-v1";
const NOTIFICATION_KEY = "daymark-notifications-enabled";
const VIEWS = {
  inbox: { title: "Your inbox", description: "A clear mind starts with a clear list.", label: "Inbox", section: "All tasks" },
  today: { title: "Today, made yours", description: "A little progress goes a long way.", label: "Today", section: "Today’s tasks" },
  upcoming: { title: "Look ahead", description: "Good things are easier with a little planning.", label: "Upcoming", section: "Coming up" },
  completed: { title: "Look at you go", description: "Every little win deserves a moment.", label: "Completed", section: "Completed tasks" },
};

let tasks = loadTasks();
let activeView = "inbox";
let editingId = null;
let toastTimeout;

const taskList = document.querySelector("#task-list");
const taskDialog = document.querySelector("#task-dialog");
const taskForm = document.querySelector("#task-form");
const titleInput = document.querySelector("#task-title");
const searchInput = document.querySelector("#search-input");
const sortSelect = document.querySelector("#sort-select");

function loadTasks() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(stored) ? stored.filter((task) => task && typeof task.id === "string" && typeof task.title === "string") : [];
  } catch (error) {
    console.error("Could not load saved tasks.", error);
    return [];
  }
}

function saveTasks() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  } catch (error) {
    console.error("Could not save tasks.", error);
    showToast("Couldn’t save your changes. Check your browser storage.");
  }
}

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function taskDate(task) {
  if (!task.dueAt) return null;
  const date = new Date(task.dueAt);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isToday(task) {
  const date = taskDate(task);
  return date && localDateKey(date) === localDateKey(new Date());
}

function isUpcoming(task) {
  const date = taskDate(task);
  return date && localDateKey(date) > localDateKey(new Date());
}

function getVisibleTasks() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  let visible = tasks.filter((task) => {
    if (activeView === "today") return !task.completed && isToday(task);
    if (activeView === "upcoming") return !task.completed && isUpcoming(task);
    if (activeView === "completed") return task.completed;
    return !task.completed;
  });
  if (query) visible = visible.filter((task) => task.title.toLocaleLowerCase().includes(query));

  const priorityOrder = { high: 0, medium: 1, low: 2 };
  visible.sort((a, b) => {
    if (sortSelect.value === "priority") {
      return (priorityOrder[a.priority] ?? 1) - (priorityOrder[b.priority] ?? 1) || compareDate(a, b);
    }
    if (sortSelect.value === "created") return (b.createdAt || "").localeCompare(a.createdAt || "");
    return compareDate(a, b);
  });
  return visible;
}

function compareDate(a, b) {
  const aDate = taskDate(a)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const bDate = taskDate(b)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  return aDate - bDate || (a.createdAt || "").localeCompare(b.createdAt || "");
}

function formatDueDate(task) {
  const date = taskDate(task);
  if (!date) return { text: "No due date", overdue: false };
  const todayKey = localDateKey(new Date());
  const key = localDateKey(date);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  let label;
  if (key === todayKey) label = "Today";
  else if (key === localDateKey(tomorrow)) label = "Tomorrow";
  else label = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
  if (task.hasTime) label += ` · ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date)}`;
  const overdue = key < todayKey || (key === todayKey && task.hasTime && date.getTime() < Date.now() && !task.completed);
  return { text: label, overdue };
}

function updateCounts() {
  const active = tasks.filter((task) => !task.completed);
  document.querySelector("#inbox-count").textContent = active.length;
  document.querySelector("#today-count").textContent = active.filter(isToday).length;
  document.querySelector("#upcoming-count").textContent = active.filter(isUpcoming).length;
  document.querySelector("#completed-count").textContent = tasks.filter((task) => task.completed).length;

  const todayTasks = active.filter(isToday);
  const finishedToday = tasks.filter((task) => task.completed && isToday(task));
  const totalToday = todayTasks.length + finishedToday.length;
  const progress = totalToday ? Math.round((finishedToday.length / totalToday) * 100) : 0;
  document.querySelector("#progress-value").textContent = `${progress}%`;
  document.querySelector("#progress-bar").style.width = `${progress}%`;
  document.querySelector("#focus-message").textContent = totalToday
    ? progress === 100 ? "You showed up for yourself today." : `${finishedToday.length} of ${totalToday} tasks done.`
    : "Make room for what matters.";
  document.querySelector("#focus-submessage").textContent = totalToday
    ? progress === 100 ? "Take a breath. You’ve earned it." : "One step at a time — you’re doing great."
    : "Every completed task is a little win.";
}

function createTaskCard(task) {
  const card = document.createElement("article");
  card.className = `task-card${task.completed ? " is-completed" : ""}`;
  const due = formatDueDate(task);
  const priority = ["high", "medium", "low"].includes(task.priority) ? task.priority : "medium";
  card.innerHTML = `
    <button class="task-check" type="button" data-action="toggle" data-id="${escapeAttribute(task.id)}" aria-label="${task.completed ? "Mark incomplete" : "Mark complete"}: ${escapeAttribute(task.title)}" aria-pressed="${task.completed}"><span>${task.completed ? "✓" : ""}</span></button>
    <div class="task-body">
      <span class="task-title"></span>
      <div class="task-meta"><span class="due-meta${due.overdue ? " overdue" : ""}"><span class="due-icon" aria-hidden="true"></span>${escapeHtml(due.text)}</span><span class="priority-pill ${priority}">${priority[0].toUpperCase()}${priority.slice(1)} priority</span></div>
    </div>
    <div class="task-actions">
      <button class="task-action" type="button" data-action="edit" data-id="${escapeAttribute(task.id)}" aria-label="Edit task: ${escapeAttribute(task.title)}">✎</button>
      <button class="task-action delete" type="button" data-action="delete" data-id="${escapeAttribute(task.id)}" aria-label="Delete task: ${escapeAttribute(task.title)}">×</button>
    </div>`;
  card.querySelector(".task-title").textContent = task.title;
  return card;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

function render() {
  const view = VIEWS[activeView];
  document.querySelector("#breadcrumb-view").textContent = view.label;
  document.querySelector("#page-title").innerHTML = `${view.title}<span class="title-period">.</span>`;
  document.querySelector("#page-description").textContent = view.description;
  document.querySelector("#task-section-heading").textContent = view.section;
  document.querySelectorAll(".nav-item").forEach((item) => {
    const selected = item.dataset.view === activeView;
    item.classList.toggle("active", selected);
    item.setAttribute("aria-current", selected ? "page" : "false");
  });
  const visible = getVisibleTasks();
  document.querySelector("#task-total").textContent = visible.length;
  taskList.replaceChildren();
  if (!visible.length) {
    const hasQuery = searchInput.value.trim().length > 0;
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const message = hasQuery
      ? ["No matches found", "Try another search to find what you’re looking for."]
      : activeView === "completed"
        ? ["Nothing checked off yet", "Your completed tasks will find a home here."]
        : activeView === "today"
          ? ["Your day is wide open", "Add a task to give your day a little direction."]
          : activeView === "upcoming"
            ? ["Nothing on the horizon", "Tasks with a future date will show up here."]
            : ["A little breathing room", "Add a task and make space for what matters."];
    empty.innerHTML = `<div class="empty-illustration" aria-hidden="true">✳</div><h3>${message[0]}</h3><p>${message[1]}</p>`;
    if (!hasQuery && activeView !== "completed") {
      const addButton = document.createElement("button");
      addButton.type = "button";
      addButton.className = "primary-button";
      addButton.innerHTML = '<span class="plus-icon" aria-hidden="true"></span> Add a task';
      addButton.addEventListener("click", () => openDialog());
      empty.append(addButton);
    }
    taskList.append(empty);
  } else {
    taskList.append(...visible.map(createTaskCard));
  }
  updateCounts();
}

function openDialog(task = null) {
  editingId = task?.id ?? null;
  document.querySelector("#dialog-title").textContent = task ? "Edit task" : "Add a task";
  document.querySelector(".save-task-button").innerHTML = task ? 'Save changes <span aria-hidden="true">→</span>' : 'Save task <span aria-hidden="true">→</span>';
  titleInput.value = task?.title ?? "";
  document.querySelector("#task-priority").value = task?.priority ?? "medium";
  const due = taskDate(task || {});
  document.querySelector("#task-due").value = due ? localDateKey(due) : "";
  document.querySelector("#task-time").value = task?.hasTime && due
    ? `${String(due.getHours()).padStart(2, "0")}:${String(due.getMinutes()).padStart(2, "0")}`
    : "";
  taskDialog.showModal();
  requestAnimationFrame(() => titleInput.focus());
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove("visible"), 2800);
}

function setNotificationState(enabled) {
  document.querySelector("#notification-label").textContent = enabled ? "Reminders enabled" : "Enable reminders";
  document.querySelector("#notification-dot").classList.toggle("enabled", enabled);
}

function syncNotificationState() {
  const enabled = "Notification" in window
    && Notification.permission === "granted"
    && localStorage.getItem(NOTIFICATION_KEY) === "true";
  setNotificationState(enabled);
}

async function enableNotifications() {
  if (!("Notification" in window)) {
    showToast("This browser doesn’t support notifications.");
    return;
  }
  try {
    const permission = Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
    if (permission === "granted") {
      localStorage.setItem(NOTIFICATION_KEY, "true");
      syncNotificationState();
      showToast("Reminders are enabled.");
      checkReminders();
    } else {
      showToast("Notifications are blocked. You can enable them in browser settings.");
    }
  } catch (error) {
    console.error("Could not enable notifications.", error);
    showToast("Couldn’t enable notifications in this browser.");
  }
}

function checkReminders() {
  if (!("Notification" in window) || Notification.permission !== "granted" || localStorage.getItem(NOTIFICATION_KEY) !== "true") return;
  let changed = false;
  const now = Date.now();
  tasks.forEach((task) => {
    const due = taskDate(task);
    if (!task.completed && task.hasTime && !task.notified && due && due.getTime() <= now) {
      new Notification("Daymark reminder", { body: task.title, tag: `daymark-${task.id}` });
      task.notified = true;
      changed = true;
    }
  });
  if (changed) saveTasks();
}

document.querySelectorAll(".nav-item").forEach((item) => {
  item.addEventListener("click", () => {
    activeView = item.dataset.view;
    searchInput.value = "";
    render();
  });
});

document.querySelector("#add-task-button").addEventListener("click", () => openDialog());
document.querySelectorAll(".close-dialog").forEach((button) => button.addEventListener("click", () => taskDialog.close()));
document.querySelector("#notification-button").addEventListener("click", enableNotifications);
searchInput.addEventListener("input", render);
sortSelect.addEventListener("change", render);

taskForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!taskForm.reportValidity()) return;
  const title = titleInput.value.trim();
  if (!title) {
    titleInput.setCustomValidity("Please enter a task.");
    titleInput.reportValidity();
    return;
  }
  titleInput.setCustomValidity("");
  const dateValue = document.querySelector("#task-due").value;
  const timeValue = document.querySelector("#task-time").value;
  let dueAt = null;
  if (dateValue) {
    dueAt = new Date(`${dateValue}T${timeValue || "23:59"}`).toISOString();
  } else if (timeValue) {
    showToast("Choose a date to set a reminder time.");
    document.querySelector("#task-due").focus();
    return;
  }
  const previous = tasks.find((task) => task.id === editingId);
  const updated = {
    id: editingId || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    title,
    dueAt,
    hasTime: Boolean(dateValue && timeValue),
    priority: document.querySelector("#task-priority").value,
    completed: previous?.completed ?? false,
    createdAt: previous?.createdAt ?? new Date().toISOString(),
    notified: previous && previous.dueAt === dueAt ? Boolean(previous.notified) : false,
  };
  if (editingId) tasks = tasks.map((task) => task.id === editingId ? updated : task);
  else tasks.push(updated);
  saveTasks();
  taskDialog.close();
  taskForm.reset();
  render();
  showToast(editingId ? "Task updated." : "Task added.");
  editingId = null;
  checkReminders();
});

taskList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const task = tasks.find((item) => item.id === button.dataset.id);
  if (!task) return;
  if (button.dataset.action === "toggle") {
    task.completed = !task.completed;
    saveTasks();
    render();
    showToast(task.completed ? "Nice work — task completed." : "Task moved back to your list.");
  } else if (button.dataset.action === "edit") {
    openDialog(task);
  } else if (button.dataset.action === "delete") {
    tasks = tasks.filter((item) => item.id !== task.id);
    saveTasks();
    render();
    showToast("Task deleted.");
  }
});

taskDialog.addEventListener("click", (event) => {
  if (event.target === taskDialog) taskDialog.close();
});
taskDialog.addEventListener("close", () => {
  taskForm.reset();
  titleInput.setCustomValidity("");
  editingId = null;
});

document.addEventListener("keydown", (event) => {
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if ((event.key.toLowerCase() === "n" && !typing) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
    event.preventDefault();
    if (!taskDialog.open) openDialog();
    else titleInput.focus();
  }
  if (event.key === "Escape" && taskDialog.open) taskDialog.close();
});

document.querySelector("#date-eyebrow").textContent = new Intl.DateTimeFormat(undefined, {
  weekday: "long", month: "long", day: "numeric",
}).format(new Date()).toUpperCase();
syncNotificationState();
render();
checkReminders();
window.setInterval(checkReminders, 30_000);
