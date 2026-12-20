# Daymark

A calm, simple task reminder app that runs in your browser.

## Run it

Open `index.html` in a modern browser. No build step or dependencies are required.

Tasks are saved in your browser’s local storage. To receive due-time notifications while Daymark is open, choose **Enable reminders** and allow notifications. Browser notifications require a secure context (such as `localhost` or HTTPS); reminders are checked every 30 seconds.

## Features

- Add, edit, complete, and delete tasks
- Set due dates, optional reminder times, and priorities
- Browse Inbox, Today, Upcoming, and Completed views
- Search tasks and sort by due date, priority, or recently added
- Track today’s completion progress

## React Native app

The Expo/React Native version is in [`mobile/`](./mobile). It includes the same task views and task management features, stores tasks on-device, and can schedule local reminders.

```sh
cd mobile
npm install
npm start
```

Open the project with Expo Go or a development build. To run on a simulator, use `npm run ios` on macOS with Xcode or `npm run android` with Android Studio. Store-ready iOS and Android builds can be created with Expo's cloud build service.
