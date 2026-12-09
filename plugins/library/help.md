library: books the person reads in the app, and the shared journal. Text (.txt) and Markdown (.md) books only for now; EPUB and PDF are not supported yet.

There is no `res library` verb and no route for you yet: the routes below answer the person's signed-in session (the Library page is still to come). They are listed so you know what the person's shelf holds and how a margin note is shaped.

Under /api/plugins/library: GET /books (the shelf), GET /books/:id and /books/:id/chapters/:index (a book, then one chapter), PUT /books/:id/progress, POST /books/:id/bookmarks and /notes, GET /journal and POST /journal/:id/replies. Marks carry an author, `person` or `companion`; a note may answer another with `replyTo`. Today the author is whatever the page sends; your own door to write as `companion` comes in a later slice.

Books are kept beside the app's database, in a `library` folder. A book may be up to 5 MB and 3000 chapters; a note or reply up to 4000 characters, a quote 1000, a bookmark label and a title 200.
