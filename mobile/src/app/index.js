import AsyncStorage from "@react-native-async-storage/async-storage";
import DateTimePicker from "@react-native-community/datetimepicker";
import * as Notifications from "expo-notifications";
import { AndroidImportance, SchedulableTriggerInputTypes } from "expo-notifications";
import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

const STORAGE_KEY = "daymark-tasks-v1";
const NOTIFICATION_KEY = "daymark-notifications-enabled";
const COLORS = {
  background: "#F6F7F5",
  paper: "#FFFFFF",
  green: "#376E55",
  greenDark: "#28573F",
  greenLight: "#EDF4EF",
  text: "#2E3931",
  muted: "#8C938D",
  line: "#E8EBE6",
  high: "#C87563",
  medium: "#C3A45B",
  low: "#819684",
};

const VIEWS = {
  inbox: {
    label: "Inbox",
    title: "Your inbox",
    description: "A clear mind starts with a clear list.",
    section: "All tasks",
  },
  today: {
    label: "Today",
    title: "Today, made yours",
    description: "A little progress goes a long way.",
    section: "Today's tasks",
  },
  upcoming: {
    label: "Upcoming",
    title: "Look ahead",
    description: "Good things are easier with a little planning.",
    section: "Coming up",
  },
  completed: {
    label: "Done",
    title: "Look at you go",
    description: "Every little win deserves a moment.",
    section: "Completed tasks",
  },
};

const PRIORITIES = ["low", "medium", "high"];
const SORTS = [
  { key: "date", label: "Due date" },
  { key: "priority", label: "Priority" },
  { key: "created", label: "Recently added" },
];

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseDueDate(task) {
  if (!task?.dueAt) return null;
  const date = new Date(task.dueAt);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isToday(task) {
  const date = parseDueDate(task);
  return Boolean(date && localDateKey(date) === localDateKey(new Date()));
}

function isUpcoming(task) {
  const date = parseDueDate(task);
  return Boolean(date && localDateKey(date) > localDateKey(new Date()));
}

function dueLabel(task) {
  const date = parseDueDate(task);
  if (!date) return { text: "No due date", overdue: false };

  const todayKey = localDateKey(new Date());
  const dueKey = localDateKey(date);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  let text;

  if (dueKey === todayKey) text = "Today";
  else if (dueKey === localDateKey(tomorrow)) text = "Tomorrow";
  else text = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);

  if (task.hasTime) {
    text += ` · ${new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(date)}`;
  }

  return {
    text,
    overdue:
      !task.completed &&
      (dueKey < todayKey || (dueKey === todayKey && task.hasTime && date.getTime() < Date.now())),
  };
}

function visibleTasks(tasks, activeView, query, sortBy) {
  const search = query.trim().toLocaleLowerCase();
  const priorityOrder = { high: 0, medium: 1, low: 2 };
  const result = tasks.filter((task) => {
    if (activeView === "today") return !task.completed && isToday(task);
    if (activeView === "upcoming") return !task.completed && isUpcoming(task);
    if (activeView === "completed") return task.completed;
    return !task.completed;
  }).filter((task) => !search || task.title.toLocaleLowerCase().includes(search));

  result.sort((a, b) => {
    if (sortBy === "priority") {
      return (priorityOrder[a.priority] ?? 1) - (priorityOrder[b.priority] ?? 1) || compareDate(a, b);
    }
    if (sortBy === "created") return (b.createdAt || "").localeCompare(a.createdAt || "");
    return compareDate(a, b);
  });
  return result;
}

function compareDate(a, b) {
  const aDate = parseDueDate(a)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const bDate = parseDueDate(b)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  return aDate - bDate || (a.createdAt || "").localeCompare(b.createdAt || "");
}

function formatDate(date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(date);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

async function syncReminders(nextTasks, enabled) {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (!enabled) return;
    const permission = await Notifications.getPermissionsAsync();
    if (permission.status !== "granted") return;
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("daymark-reminders", {
        name: "Task reminders",
        importance: AndroidImportance.DEFAULT,
      });
    }
    const now = Date.now();
    const scheduledTasks = nextTasks.filter((task) => {
      const due = parseDueDate(task);
      return !task.completed && task.hasTime && due && due.getTime() > now;
    });
    for (const task of scheduledTasks) {
      const due = parseDueDate(task);
      await Notifications.scheduleNotificationAsync({
        content: {
          title: "Daymark reminder",
          body: task.title,
          data: { taskId: task.id },
        },
        trigger: {
          type: SchedulableTriggerInputTypes.DATE,
          date: due,
          ...(Platform.OS === "android" ? { channelId: "daymark-reminders" } : {}),
        },
      });
    }
  } catch (error) {
    console.error("Could not update task reminders.", error);
    Alert.alert("Couldn't update reminders", errorMessage(error));
  }
}

export default function HomeScreen() {
  const [tasks, setTasks] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [activeView, setActiveView] = useState("inbox");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState("date");
  const [remindersEnabled, setRemindersEnabled] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("medium");
  const [dueDate, setDueDate] = useState(null);
  const [dueTime, setDueTime] = useState(null);
  const [pickerMode, setPickerMode] = useState(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    async function loadSavedData() {
      try {
        const [storedTasks, storedReminders] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(NOTIFICATION_KEY),
        ]);
        if (!active) return;
        if (storedTasks) {
          const parsed = JSON.parse(storedTasks);
          if (Array.isArray(parsed)) {
            setTasks(parsed.filter((task) => task && typeof task.id === "string" && typeof task.title === "string"));
          } else {
            throw new Error("Saved tasks have an invalid format.");
          }
        }
        setRemindersEnabled(storedReminders === "true");
      } catch (error) {
        console.error("Could not load saved Daymark data.", error);
        Alert.alert("Couldn't load your tasks", errorMessage(error));
      } finally {
        if (active) setLoaded(true);
      }
    }
    loadSavedData();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(tasks)).catch((error) => {
      console.error("Could not save tasks.", error);
      Alert.alert("Couldn't save your changes", errorMessage(error));
    });
  }, [loaded, tasks]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 2600);
    return () => clearTimeout(timer);
  }, [notice]);

  const filteredTasks = useMemo(
    () => visibleTasks(tasks, activeView, query, sortBy),
    [tasks, activeView, query, sortBy],
  );
  const activeTasks = tasks.filter((task) => !task.completed);
  const todayTasks = activeTasks.filter(isToday);
  const completedToday = tasks.filter((task) => task.completed && isToday(task));
  const todayTotal = todayTasks.length + completedToday.length;
  const progress = todayTotal ? Math.round((completedToday.length / todayTotal) * 100) : 0;
  const view = VIEWS[activeView];
  const counts = {
    inbox: activeTasks.length,
    today: todayTasks.length,
    upcoming: activeTasks.filter(isUpcoming).length,
    completed: tasks.filter((task) => task.completed).length,
  };

  function showNotice(message) {
    setNotice(message);
  }

  function openTaskForm(task = null) {
    setEditingTask(task);
    setTitle(task?.title ?? "");
    setPriority(task?.priority ?? "medium");
    const parsedDate = parseDueDate(task || {});
    setDueDate(parsedDate);
    setDueTime(task?.hasTime && parsedDate ? parsedDate : null);
    setPickerMode(null);
    setModalVisible(true);
  }

  function closeTaskForm() {
    setPickerMode(null);
    setModalVisible(false);
    setEditingTask(null);
  }

  async function toggleReminders() {
    if (remindersEnabled) {
      try {
        await AsyncStorage.setItem(NOTIFICATION_KEY, "false");
        setRemindersEnabled(false);
        await syncReminders(tasks, false);
        showNotice("Reminders are off.");
      } catch (error) {
        console.error("Could not disable reminders.", error);
        Alert.alert("Couldn't update reminders", errorMessage(error));
      }
      return;
    }

    try {
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync("daymark-reminders", {
          name: "Task reminders",
          importance: AndroidImportance.DEFAULT,
        });
      }
      const permission = await Notifications.requestPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert(
          "Notifications are off",
          "Allow notifications in your device settings to receive task reminders.",
        );
        return;
      }
      await AsyncStorage.setItem(NOTIFICATION_KEY, "true");
      setRemindersEnabled(true);
      await syncReminders(tasks, true);
      showNotice("Reminders are enabled.");
    } catch (error) {
      console.error("Could not enable reminders.", error);
      Alert.alert("Couldn't enable reminders", errorMessage(error));
    }
  }

  async function saveTask() {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      Alert.alert("Add a task name", "Enter a short description of what needs doing.");
      return;
    }

    let dueAt = null;
    if (dueDate) {
      const due = new Date(dueDate);
      if (dueTime) due.setHours(dueTime.getHours(), dueTime.getMinutes(), 0, 0);
      else due.setHours(23, 59, 0, 0);
      dueAt = due.toISOString();
    }

    const now = new Date().toISOString();
    const updatedTask = {
      id: editingTask?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      title: cleanTitle,
      dueAt,
      hasTime: Boolean(dueDate && dueTime),
      priority,
      completed: editingTask?.completed ?? false,
      createdAt: editingTask?.createdAt ?? now,
    };
    const nextTasks = editingTask
      ? tasks.map((task) => (task.id === editingTask.id ? updatedTask : task))
      : [...tasks, updatedTask];
    setTasks(nextTasks);
    closeTaskForm();
    await syncReminders(nextTasks, remindersEnabled);
    showNotice(editingTask ? "Task updated." : "Task added.");
  }

  async function toggleTask(task) {
    const nextTasks = tasks.map((item) =>
      item.id === task.id ? { ...item, completed: !item.completed } : item,
    );
    setTasks(nextTasks);
    await syncReminders(nextTasks, remindersEnabled);
    showNotice(task.completed ? "Task moved back to your list." : "Nice work — task completed.");
  }

  function deleteTask(task) {
    Alert.alert("Delete this task?", task.title, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          const nextTasks = tasks.filter((item) => item.id !== task.id);
          setTasks(nextTasks);
          syncReminders(nextTasks, remindersEnabled);
          showNotice("Task deleted.");
        },
      },
    ]);
  }

  function handleDateChange(event, selectedDate) {
    if (event.type === "dismissed") {
      if (Platform.OS === "android") setPickerMode(null);
      return;
    }
    if (selectedDate) {
      if (pickerMode === "date") setDueDate(selectedDate);
      else setDueTime(selectedDate);
    }
    if (Platform.OS === "android") setPickerMode(null);
  }

  function renderTask({ item }) {
    const due = dueLabel(item);
    const priorityColor = COLORS[item.priority] || COLORS.medium;
    return (
      <View style={[styles.taskCard, item.completed && styles.completedCard]}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: item.completed }}
          accessibilityLabel={`${item.completed ? "Mark incomplete" : "Mark complete"}: ${item.title}`}
          onPress={() => toggleTask(item)}
          style={[styles.checkButton, item.completed && styles.checkButtonDone]}
        >
          {item.completed ? <Text style={styles.checkmark}>✓</Text> : null}
        </Pressable>
        <Pressable style={styles.taskCopy} onPress={() => openTaskForm(item)}>
          <Text style={[styles.taskTitle, item.completed && styles.completedTitle]} numberOfLines={2}>
            {item.title}
          </Text>
          <View style={styles.taskMeta}>
            <Text style={[styles.dueText, due.overdue && styles.overdueText]}>{due.text}</Text>
            <View style={[styles.priorityDot, { backgroundColor: priorityColor }]} />
            <Text style={styles.priorityText}>{item.priority} priority</Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Edit ${item.title}`}
          onPress={() => openTaskForm(item)}
          hitSlop={8}
          style={styles.iconButton}
        >
          <Text style={styles.editIcon}>✎</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Delete ${item.title}`}
          onPress={() => deleteTask(item)}
          hitSlop={8}
          style={styles.iconButton}
        >
          <Text style={styles.deleteIcon}>×</Text>
        </Pressable>
      </View>
    );
  }

  const emptyCopy = query.trim()
    ? ["No matches found", "Try another search to find what you're looking for."]
    : activeView === "completed"
      ? ["Nothing checked off yet", "Your completed tasks will find a home here."]
      : activeView === "today"
        ? ["Your day is wide open", "Add a task to give your day a little direction."]
        : activeView === "upcoming"
          ? ["Nothing on the horizon", "Tasks with a future date will show up here."]
          : ["A little breathing room", "Add a task and make space for what matters."];

  const listHeader = (
    <View>
      <View style={styles.heading}>
        <Text style={styles.eyebrow}>{formatDate(new Date()).toUpperCase()}</Text>
        <Text style={styles.pageTitle}>{view.title}<Text style={styles.period}>.</Text></Text>
        <Text style={styles.pageDescription}>{view.description}</Text>
        <Pressable style={styles.addButton} onPress={() => openTaskForm()}>
          <Text style={styles.addButtonText}><Text style={styles.plus}>＋</Text> Add a task</Text>
        </Pressable>
      </View>

      <View style={styles.focusCard}>
        <View style={styles.focusIcon}><Text style={styles.sparkle}>✳</Text></View>
        <View style={styles.focusCopy}>
          <Text style={styles.focusLabel}>A MOMENT FOR YOU</Text>
          <Text style={styles.focusTitle}>
            {todayTotal ? (progress === 100 ? "You showed up for yourself today." : `${completedToday.length} of ${todayTotal} tasks done.`) : "Make room for what matters."}
          </Text>
          <Text style={styles.focusSubtitle}>
            {todayTotal ? (progress === 100 ? "Take a breath. You've earned it." : "One step at a time — you're doing great.") : "Every completed task is a little win."}
          </Text>
        </View>
        <View style={styles.progressRow}>
          <View style={styles.progressHeading}>
            <Text style={styles.progressLabel}>{"Today's progress"}</Text>
            <Text style={styles.progressValue}>{progress}%</Text>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress}%` }]} />
          </View>
        </View>
      </View>

      <View style={styles.sectionHeading}>
        <View style={styles.sectionTitleWrap}>
          <Text style={styles.sectionTitle}>{view.section}</Text>
          <Text style={styles.totalCount}>{filteredTasks.length}</Text>
        </View>
        <Text style={styles.sortLabel}>Sort</Text>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.sortOptions}
      >
        {SORTS.map((sort) => (
          <Pressable
            key={sort.key}
            style={[styles.sortChip, sortBy === sort.key && styles.sortChipActive]}
            onPress={() => setSortBy(sort.key)}
          >
            <Text style={[styles.sortText, sortBy === sort.key && styles.sortTextActive]}>{sort.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.topHeader}>
        <View style={styles.brandWrap}>
          <View style={styles.brandMark}><Text style={styles.brandCheck}>✓</Text></View>
          <Text style={styles.brand}>daymark<Text style={styles.period}>.</Text></Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={remindersEnabled ? "Disable reminders" : "Enable reminders"}
          onPress={toggleReminders}
          style={[styles.reminderButton, remindersEnabled && styles.reminderButtonEnabled]}
        >
          <Text style={styles.bell}>♧</Text>
          <Text style={styles.reminderLabel}>{remindersEnabled ? "Reminders on" : "Reminders"}</Text>
        </Pressable>
      </View>

      <View style={styles.searchWrap}>
        <Text style={styles.searchIcon}>⌕</Text>
        <TextInput
          accessibilityLabel="Search tasks"
          value={query}
          onChangeText={setQuery}
          placeholder="Search tasks..."
          placeholderTextColor="#AAB0AA"
          returnKeyType="search"
          style={styles.searchInput}
        />
        {query ? (
          <Pressable accessibilityLabel="Clear search" onPress={() => setQuery("")}>
            <Text style={styles.clearSearch}>×</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabs}
      >
        {Object.entries(VIEWS).map(([key, item]) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeView === key }}
            onPress={() => setActiveView(key)}
            style={[styles.tab, activeView === key && styles.tabActive]}
          >
            <Text style={[styles.tabLabel, activeView === key && styles.tabLabelActive]}>{item.label}</Text>
            <Text style={[styles.tabCount, activeView === key && styles.tabCountActive]}>{counts[key]}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <FlatList
        data={loaded ? filteredTasks : []}
        keyExtractor={(item) => item.id}
        renderItem={renderTask}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
          loaded ? (
            <View style={styles.emptyState}>
              <View style={styles.emptyMark}><Text style={styles.sparkle}>✳</Text></View>
              <Text style={styles.emptyTitle}>{emptyCopy[0]}</Text>
              <Text style={styles.emptyDescription}>{emptyCopy[1]}</Text>
              {!query.trim() && activeView !== "completed" ? (
                <Pressable style={styles.emptyAddButton} onPress={() => openTaskForm()}>
                  <Text style={styles.emptyAddText}>＋ Add a task</Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <Text style={styles.loadingText}>Loading your tasks…</Text>
          )
        }
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        ListFooterComponent={<Text style={styles.footer}>Take it one task at a time. <Text style={styles.footerHeart}>♥</Text></Text>}
      />

      {notice ? (
        <View accessibilityLiveRegion="polite" style={styles.toast}>
          <Text style={styles.toastText}>{notice}</Text>
        </View>
      ) : null}

      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={closeTaskForm}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={closeTaskForm} />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalEyebrow}>MAKE IT HAPPEN</Text>
                <Text style={styles.modalTitle}>{editingTask ? "Edit task" : "Add a task"}</Text>
              </View>
              <Pressable accessibilityLabel="Close" onPress={closeTaskForm} style={styles.modalClose}>
                <Text style={styles.modalCloseText}>×</Text>
              </Pressable>
            </View>

            <Text style={styles.fieldLabel}>What needs doing?</Text>
            <TextInput
              autoFocus
              value={title}
              onChangeText={setTitle}
              maxLength={120}
              placeholder="e.g. Plan the week ahead"
              placeholderTextColor="#AFB6AF"
              style={styles.titleInput}
              returnKeyType="done"
            />

            <View style={styles.formRow}>
              <View style={styles.formField}>
                <Text style={styles.fieldLabel}>Date</Text>
                <Pressable style={styles.pickerButton} onPress={() => setPickerMode("date")}>
                  <Text style={[styles.pickerButtonText, !dueDate && styles.placeholder]}>
                    {dueDate ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(dueDate) : "Choose date"}
                  </Text>
                </Pressable>
              </View>
              <View style={styles.formField}>
                <Text style={styles.fieldLabel}>Time <Text style={styles.optional}>optional</Text></Text>
                <Pressable
                  disabled={!dueDate}
                  style={[styles.pickerButton, !dueDate && styles.disabledButton]}
                  onPress={() => setPickerMode("time")}
                >
                  <Text style={[styles.pickerButtonText, !dueTime && styles.placeholder]}>
                    {dueTime ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(dueTime) : "Choose time"}
                  </Text>
                </Pressable>
              </View>
            </View>

            {dueDate || dueTime ? (
              <Pressable
                onPress={() => {
                  setDueDate(null);
                  setDueTime(null);
                  setPickerMode(null);
                }}
                style={styles.clearDateButton}
              >
                <Text style={styles.clearDateText}>Clear date and time</Text>
              </Pressable>
            ) : null}

            {pickerMode ? (
              <View style={styles.datePickerWrap}>
                <DateTimePicker
                  value={pickerMode === "date" ? dueDate || new Date() : dueTime || new Date()}
                  mode={pickerMode}
                  display={Platform.OS === "ios" ? "spinner" : "default"}
                  onChange={handleDateChange}
                  minimumDate={pickerMode === "date" ? new Date(2000, 0, 1) : undefined}
                  themeVariant="light"
                />
                {Platform.OS === "ios" ? (
                  <Pressable onPress={() => setPickerMode(null)} style={styles.pickerDone}>
                    <Text style={styles.pickerDoneText}>Done</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            <Text style={styles.fieldLabel}>Priority</Text>
            <View style={styles.priorityOptions}>
              {PRIORITIES.map((value) => (
                <Pressable
                  key={value}
                  onPress={() => setPriority(value)}
                  style={[styles.priorityOption, priority === value && styles.priorityOptionActive]}
                >
                  <View style={[styles.priorityDot, { backgroundColor: COLORS[value] }]} />
                  <Text style={[styles.priorityOptionText, priority === value && styles.priorityOptionTextActive]}>
                    {value[0].toUpperCase() + value.slice(1)}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.modalActions}>
              <Pressable onPress={closeTaskForm} style={styles.cancelButton}>
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={saveTask} style={styles.saveButton}>
                <Text style={styles.saveText}>{editingTask ? "Save changes" : "Save task"}  →</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  topHeader: {
    minHeight: 62,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.paper,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
  },
  brandWrap: { flexDirection: "row", alignItems: "center", gap: 9 },
  brandMark: {
    width: 30,
    height: 30,
    borderWidth: 1.5,
    borderColor: "#78A084",
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  brandCheck: { color: COLORS.green, fontSize: 17, fontWeight: "700" },
  brand: { color: "#28362E", fontSize: 21, fontWeight: "800", letterSpacing: -1 },
  period: { color: "#78A084" },
  reminderButton: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.paper,
  },
  reminderButtonEnabled: { backgroundColor: COLORS.greenLight, borderColor: "#DCE9DF" },
  bell: { color: COLORS.green, fontSize: 17 },
  reminderLabel: { color: COLORS.green, fontSize: 11, fontWeight: "600" },
  searchWrap: {
    height: 42,
    marginHorizontal: 18,
    marginTop: 13,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.paper,
  },
  searchIcon: { color: "#9CA59D", fontSize: 22, lineHeight: 25 },
  searchInput: { flex: 1, paddingVertical: 0, color: COLORS.text, fontSize: 14 },
  clearSearch: { color: COLORS.muted, fontSize: 22 },
  tabs: { gap: 8, paddingHorizontal: 18, paddingVertical: 13 },
  tab: {
    minHeight: 36,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.paper,
  },
  tabActive: { backgroundColor: COLORS.greenLight, borderColor: "#DFEAE0" },
  tabLabel: { color: "#778078", fontSize: 12, fontWeight: "500" },
  tabLabelActive: { color: COLORS.green, fontWeight: "700" },
  tabCount: { color: "#A1A7A1", fontSize: 11 },
  tabCountActive: { color: COLORS.green },
  listContent: { paddingHorizontal: 18, paddingBottom: 26 },
  heading: { paddingTop: 4, paddingBottom: 20 },
  eyebrow: { marginBottom: 7, color: "#8C978F", fontSize: 10, fontWeight: "700", letterSpacing: 0.8 },
  pageTitle: { color: COLORS.text, fontSize: 27, fontWeight: "700", letterSpacing: -0.8 },
  pageDescription: { marginTop: 5, color: "#929A92", fontSize: 12 },
  addButton: {
    alignSelf: "flex-start",
    marginTop: 15,
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 16,
    borderRadius: 7,
    backgroundColor: COLORS.green,
  },
  addButtonText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  plus: { fontSize: 16 },
  focusCard: {
    padding: 15,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E9EEE8",
    backgroundColor: "#F0F5EF",
  },
  focusIcon: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 19,
    backgroundColor: "#E1ECE0",
  },
  sparkle: { color: "#73957A", fontSize: 20 },
  focusCopy: { marginTop: 11 },
  focusLabel: { color: "#8A9B8B", fontSize: 9, fontWeight: "700", letterSpacing: 1 },
  focusTitle: { marginTop: 5, color: "#425547", fontSize: 13, fontWeight: "700" },
  focusSubtitle: { marginTop: 4, color: "#99A39A", fontSize: 11 },
  progressRow: { marginTop: 15 },
  progressHeading: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  progressLabel: { color: "#839087", fontSize: 11 },
  progressValue: { color: "#52775D", fontSize: 11, fontWeight: "700" },
  progressTrack: { height: 6, overflow: "hidden", borderRadius: 4, backgroundColor: "#DCE5DA" },
  progressFill: { height: "100%", borderRadius: 4, backgroundColor: "#6B9673" },
  sectionHeading: {
    marginTop: 25,
    marginBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitleWrap: { flexDirection: "row", alignItems: "center", gap: 9 },
  sectionTitle: { color: "#48534B", fontSize: 14, fontWeight: "700" },
  totalCount: {
    minWidth: 21,
    overflow: "hidden",
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 11,
    backgroundColor: "#ECEFEA",
    color: "#87918A",
    textAlign: "center",
    fontSize: 10,
  },
  sortLabel: { color: "#9AA19B", fontSize: 11 },
  sortOptions: { gap: 7, paddingBottom: 12 },
  sortChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: "#EEF0ED",
  },
  sortChipActive: { backgroundColor: "#DDEADF" },
  sortText: { color: "#828B83", fontSize: 10 },
  sortTextActive: { color: COLORS.green, fontWeight: "700" },
  taskCard: {
    minHeight: 72,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "#EBEDE9",
    backgroundColor: COLORS.paper,
  },
  completedCard: { opacity: 0.72 },
  checkButton: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: "#CBD2CB",
  },
  checkButtonDone: { backgroundColor: "#6F9A79", borderColor: "#6F9A79" },
  checkmark: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  taskCopy: { flex: 1, gap: 7 },
  taskTitle: { color: "#505B52", fontSize: 13, fontWeight: "600" },
  completedTitle: { color: "#929A93", textDecorationLine: "line-through" },
  taskMeta: { flexDirection: "row", alignItems: "center", gap: 6 },
  dueText: { color: "#9AA39B", fontSize: 10 },
  overdueText: { color: "#BF7562" },
  priorityDot: { width: 6, height: 6, borderRadius: 3 },
  priorityText: { color: "#9AA39B", fontSize: 10 },
  iconButton: { width: 26, alignItems: "center", justifyContent: "center" },
  editIcon: { color: "#879188", fontSize: 18 },
  deleteIcon: { color: "#A2AAA3", fontSize: 22, lineHeight: 24 },
  emptyState: {
    minHeight: 205,
    alignItems: "center",
    justifyContent: "center",
    padding: 22,
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#DFE5DD",
    backgroundColor: "rgba(255,255,255,0.55)",
  },
  emptyMark: {
    width: 44,
    height: 44,
    marginBottom: 12,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
    backgroundColor: "#EDF4ED",
  },
  emptyTitle: { color: "#49564B", fontSize: 14, fontWeight: "700" },
  emptyDescription: { marginTop: 6, color: "#9AA29A", textAlign: "center", fontSize: 11, lineHeight: 17 },
  emptyAddButton: {
    marginTop: 13,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 6,
    backgroundColor: COLORS.green,
  },
  emptyAddText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  loadingText: { paddingVertical: 30, color: COLORS.muted, textAlign: "center" },
  footer: { paddingVertical: 24, color: "#A5ABA5", textAlign: "center", fontSize: 10 },
  footerHeart: { color: "#A6BBA8" },
  toast: {
    position: "absolute",
    bottom: 20,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: "#344C3B",
  },
  toastText: { color: "#FFFFFF", fontSize: 12 },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(38,49,41,0.35)" },
  modalCard: {
    maxHeight: "92%",
    paddingHorizontal: 22,
    paddingTop: 23,
    paddingBottom: Platform.OS === "ios" ? 30 : 22,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    backgroundColor: COLORS.paper,
  },
  modalHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 },
  modalEyebrow: { color: "#8DA18E", fontSize: 9, fontWeight: "700", letterSpacing: 1.1 },
  modalTitle: { marginTop: 5, color: "#354239", fontSize: 21, fontWeight: "700" },
  modalClose: { width: 30, height: 30, alignItems: "center", justifyContent: "center", borderRadius: 6, backgroundColor: "#F2F5F1" },
  modalCloseText: { color: "#929C93", fontSize: 23, lineHeight: 25 },
  fieldLabel: { marginBottom: 7, color: "#69756B", fontSize: 12, fontWeight: "600" },
  titleInput: {
    height: 44,
    marginBottom: 16,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: "#E5E9E4",
    borderRadius: 7,
    color: "#465149",
    fontSize: 14,
  },
  formRow: { flexDirection: "row", gap: 12 },
  formField: { flex: 1 },
  optional: { color: "#A8AFA8", fontSize: 10, fontWeight: "400" },
  pickerButton: {
    height: 42,
    marginBottom: 14,
    paddingHorizontal: 10,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#E5E9E4",
    borderRadius: 7,
  },
  pickerButtonText: { color: "#465149", fontSize: 12 },
  placeholder: { color: "#AAB0AA" },
  disabledButton: { opacity: 0.5 },
  clearDateButton: { alignSelf: "flex-start", marginTop: -7, marginBottom: 12 },
  clearDateText: { color: COLORS.green, fontSize: 11, fontWeight: "600" },
  datePickerWrap: { marginBottom: 13, alignItems: "center" },
  pickerDone: { alignSelf: "flex-end", padding: 8 },
  pickerDoneText: { color: COLORS.green, fontWeight: "700" },
  priorityOptions: { flexDirection: "row", gap: 8, marginBottom: 20 },
  priorityOption: {
    flex: 1,
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "#E5E9E4",
    borderRadius: 7,
  },
  priorityOptionActive: { backgroundColor: "#F1F6F1", borderColor: "#C8DACB" },
  priorityOptionText: { color: "#7C867E", fontSize: 11 },
  priorityOptionTextActive: { color: COLORS.green, fontWeight: "700" },
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: 9 },
  cancelButton: { minHeight: 42, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#E5E9E4", borderRadius: 7 },
  cancelText: { color: "#6B756D", fontSize: 12, fontWeight: "600" },
  saveButton: { minHeight: 42, paddingHorizontal: 17, alignItems: "center", justifyContent: "center", borderRadius: 7, backgroundColor: COLORS.green },
  saveText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
});
