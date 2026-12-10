library: the person's shelf of books, read in the app. Text (.txt), Markdown (.md) and EPUB (.epub) books; PDF is not supported. EPUB needs Python 3 on the machine; without it the upload is refused with a sentence.

The person has a Library page (the Library tab): they upload a book, read it chapter by chapter, and keep progress, bookmarks and margin notes. Notes are marked `person` or `companion` and shown by the names set in Settings. There is no `res library` verb and no route for you yet; reading together is a later step.

The routes below answer the person's signed-in session and are listed so you know what the shelf holds. Under /api/plugins/library: GET /books (the shelf), GET /books/:id and /books/:id/chapters/:index (a book, then one chapter), PUT /books/:id/progress, POST /books/:id/bookmarks and /notes. A note may answer another with `replyTo`. Today the author is whatever the page sends; your own door to write as `companion` comes later.

Books are kept beside the app's database, in a `library` folder. A text book may be up to 5 MB and 3000 chapters, an EPUB up to 30 MB (its text counts against the same 5 MB and 3000 chapters, and its words only: no cover or pictures); a note up to 4000 characters, a quote 1000, a bookmark label and a title 200.
