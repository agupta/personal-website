# Publishing a post

Add a file like `_posts/2026-01-15-first-post.md` using the publication date
and a unique lowercase, hyphenated slug. Start the file with this header.

```markdown
---
title: "First post"
---

Write the opening paragraph here.

## A section

More **Markdown** goes here.
```

The title becomes the page heading. GitHub Pages builds the post at
`/blog/first-post/` and lists it newest first at `/blog/`. The homepage
link appears automatically when the first post is published.

For a draft, add `published: false` under the title inside the header.
Future dates stay hidden until the site rebuilds on or after that date.

To preview locally with Jekyll installed, run `jekyll serve` at the
repository root and open http://localhost:4000/.
