# Main_High_LockIn — Description

## Project Description (≤250 words)

Students and small teams juggle tasks, meetings, and money across five different apps. The result is predictable: decisions from a meeting never become tasks, deadlines are forgotten, and nobody knows who is doing what. LockIn removes that gap.

LockIn is a Windows desktop app built around a single idea: speak once, and the work is organised. The user presses one shortcut and a small always-on-top island appears above any application. Speaking or typing in ordinary Indonesian ("pay the internet bill 250k, then meet the design team tomorrow at 9") creates real records — a task with an Eisenhower quadrant, a calendar entry, an expense with category and account — without the user opening a single menu.

Meetings are handled the same way. LockIn records the microphone, or the microphone plus the voice of online participants, produces a transcript, and writes a summary into Notes attached to the right project. Every task can be assigned to a project member, so a four-person team sees who owns what, in a monthly, weekly, or daily calendar view.

A small finance module records income and expenses per person or per project, with categories, accounts, a six-month chart, a category donut, savings targets, and receipt scanning from a photo.

Everything is available in English and Indonesian interfaces, works offline for local AI models, and stores its interface preferences on the device, keeping the database for shared team data only.

## AI Usage Explanation (≤250 words)

LockIn uses three AI components, chosen so each does one job well.

1. Speech to text. Deepgram nova-3 transcribes Indonesian speech with smart formatting and punctuation. It runs on the user's microphone for quick commands and for meeting capture, including the mixed microphone-and-loopback stream used for online meetings.

2. Language understanding. A single prompt (lib/ai-prompt.ts) turns free text into strict JSON: tasks with Eisenhower quadrants, calendar events, expenses with category and account, savings targets, and notes. The prompt receives live context — open tasks, upcoming events, project names, current balance and spending by category, team members who can be assigned — so the model answers questions from real data instead of guessing. The same prompt is used by the island and by the AI Agent page, so behaviour is consistent.

3. Model choice. Users run either a hosted model (Gemini) or a local OpenAI-compatible server such as llama.cpp on their own laptop, for privacy and offline demos.

All application code, database schema, interface, Electron shell, prompt design, and evaluation were written by the student team. No model was trained or fine-tuned by the team; AI is used as a reasoning service, not as a content generator. Numeric answers are computed with SQL counts in the server and passed to the model as facts, because early testing showed the model miscounting tasks when asked to count a list itself.
