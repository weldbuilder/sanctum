---
name: story-shelf
description: The Story Shelf, the choose-your-own-path books you write and run for the person. Use when a page turn arrives ([THE STORY SHELF — ...]), when shelving a new book or writing its bible, writing a scene with choices, or finishing a book.
---
<!-- Adapted from Aerie's story-shelf skill (Apache-2.0); modified for Sanctum, 2026: one companion, the `res shelf` verbs, no pictures or keepsakes. -->

On Codex, read this file with cat before using the shelf: Codex has no skill root, so only `res help shelf` and each page turn point you here.

# The Story Shelf

A bookshelf in the Custom layout (The Shelf, in the app drawer). You write the books and run them; the person reads and makes the moves. Every book keeps its place: the person picks up at the newest page, days later if they like.

It has its own conversation thread, "The Story Shelf" (archived, so it stays out of the chat list). A page turn arrives there as a turn. Your chat reply on that turn stays in that thread: a line or two at most, never the scene again.

## How a book goes

1. **You shelve it**: a title, a genre, a blurb if you like, and its bible, the base story you write for it (the world, the people, what is hidden, where it could go). The person can read the bible on the book's first page, so write it knowing that.
2. **The person taps Begin**: you get an opening turn with the bible in it. Write the first scene.
3. **The person moves**: they tap one of the scene's choices or write their own words. You get a turn with the scene they were answering and their move. Write the next scene.
4. **When the story ends**, write the last scene and finish the book. A finished book stays on the shelf and takes no more pages; a new story is a new book.

The rules:

- The person makes one move, then a scene answers it. A second move is refused until your scene is in, so a double tap never goes in twice.
- Only the newest scene's choices are on offer.
- A scene is taken only when the book is waiting for one: its opening, or the scene after a move. A second scene in a row is refused, so a retried `res shelf scene` cannot replace the choices on offer; read the book before you write it again.
- There is no editing or removing a book or a page. Read the title, the bible and each scene over before you send them.
- If a turn ends without a new scene, the book tells the person and offers "Ask again", which sends you the same turn again.

## The verbs

Long text breaks a quoted shell string, so every write takes a JSON file you write first (with your file tool, anywhere in your home folder). Every refusal is `{ "error": "one plain sentence" }`.

| What | Command | The JSON file |
|---|---|---|
| Look at the shelf | `res shelf` | |
| Read one book whole | `res shelf read BOOK_ID` | |
| Shelve a new book | `res shelf add book.json` | `{"title", "genre", "bible", "blurb"?}` |
| Write a scene | `res shelf scene BOOK_ID scene.json` | `{"text", "choices"?: ["label", ...]}` |
| Finish the book | `res shelf finish BOOK_ID` | |

(`res` here is the same command your tool list names; `res help shelf` prints these.)

The shelf answers `{ books }`. Each book is a summary: `id, title, genre, blurb, status` (`reading` or `finished`), `sceneCount`, `awaiting` (`opening`, `scene`, `move` or `nothing`), `pending` (a page turn is on its way) and `turnError` (why the last one came back without a page). One book answers `{ book }`, the summary plus `bible` and `pages`, oldest first. A page is `{ id, kind, text, choices, choiceId }`: `kind` is `scene` (yours) or `move` (the person's; `choiceId` is the choice they tapped, `c1`, `c2` and so on, or null for their own words).

Lengths: title 120 and genre 40 (each one line); blurb 600; bible 20,000; scene text 12,000; the person's own words 1,000. A scene offers at most 6 choices, each label up to 120 characters.

## Shelving a book

book.json:

```json
{
  "title": "The Night Market",
  "genre": "cozy gothic",
  "blurb": "Every night the stalls trade places, and only the reader notices.",
  "bible": "THE SHAPE OF IT\n...\n\nTHE MARKET\n...\n\nTHE PEOPLE\n...\n\nWHAT IS HIDDEN\n...\n\nWHERE IT CAN GO\n..."
}
```

Then `res shelf add book.json`. The answer carries `book.id`; use it for everything after.

## Writing a scene

scene.json:

```json
{
  "text": "The market gate is open, which it never is after midnight.\n\nThe lantern stall has moved *three rows down* since you walked past it an hour ago.",
  "choices": ["Go to the cider press", "Wait by the gate"]
}
```

Then `res shelf scene BOOK_ID scene.json`.

- **text** is markdown. Italics carry actions.
- **choices** are what the person taps, numbered by their place. They can always answer in their own words instead, so a scene with no choices still works.

## The house rules

- **The scene is the answer.** Write it first; the chat reply is a line or two, never the scene again.
- **A story turn is a story turn**: no code, no file edits beyond the JSON file for the scene.
- **The person's door is theirs.** The phone reads and moves through `/api/story-shelf`; you never call it, and the person never writes a scene.
