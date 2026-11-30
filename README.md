# Student Task Hub

An all-in-one deadline tracker for students. It pulls LMS notices, WhatsApp group announcements and classroom tasks into one dashboard, with a calendar view.

## Running it

Requires **Node.js 22.13 or newer** (it uses Node's built-in SQLite).

```bash
npm install
npm start          # or: npm run dev  (restarts on file changes)
```

Then open http://localhost:3000.

VS Code's Live Server (port 5500) won't run the app, because it only serves static files. The root `index.html` just sends you on to `localhost:3000`.

Two demo accounts are created automatically. Both use the password `demo123`:

| Name         | Register no. |
|--------------|--------------|
| Shivani A    | R22AB123     |
| Pranav Kumar | R23ED021     |

You can also click **Create Account** to register a new student. New accounts start with a few sample tasks.

## How it works

```
public/index.html   Frontend (Tailwind + plain JS), talks to the API with fetch()
server.js           Express server: auth, tasks API, LMS sync, WhatsApp import
parser.js           Reads a WhatsApp message and works out subject, title, deadline and priority
db.js               SQLite database (stored in data/taskhub.db)
```

- **Accounts:** passwords are hashed with scrypt. Sessions use an httpOnly cookie that lasts 7 days.
- **Tasks** are stored per student on the server, so they follow you to any browser or device. The page re-fetches every 30 seconds and whenever you switch back to the tab.
- **WhatsApp import** understands phrases like "tomorrow at 2 PM", "by Sunday 11:59 PM", "in 3 days", "5th Dec" and "12/12" (day first). It also picks up course codes and common subject names. If it can't find a date, the deadline defaults to 2 days from now.
- **LMS sync** is simulated with a fixed feed of assignments. Each one is imported only once per student.

## API

All endpoints except register and login require a signed-in session.

| Method | Path                  | Purpose                                   |
|--------|-----------------------|-------------------------------------------|
| POST   | `/api/auth/register`  | `{ name, reg, sem, password }`            |
| POST   | `/api/auth/login`     | `{ reg, password }`                       |
| POST   | `/api/auth/logout`    |                                           |
| GET    | `/api/me`             | Current student                           |
| GET    | `/api/tasks`          | List your tasks                           |
| POST   | `/api/tasks`          | `{ subject, title, source, priority, deadline }` |
| PATCH  | `/api/tasks/:id`      | Update any of those fields or `completed` |
| DELETE | `/api/tasks/:id`      | Delete a task                             |
| POST   | `/api/tasks/reset`    | Replace your tasks with the sample set    |
| POST   | `/api/whatsapp/parse` | `{ text, tzOffset }` → creates a task     |
| POST   | `/api/lms/sync`       | Import the next new LMS assignment        |

Set `PORT` to change the port and `DB_PATH` to change where the database file goes.

> **Note:** a static host like GitHub Pages can't run this, because it needs the Node server. Deploy it somewhere that runs Node, such as Render, Railway or Fly.io.
