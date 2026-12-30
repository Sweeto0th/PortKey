# WAKU importer (Portkey)

Fills the WAKU story editor (web.playwaku.app) from one .zip. It writes straight
into the editor's own story data, so all text fields land in one press, then it
uploads portraits, scene images and cover images through the editor's own
upload boxes. It never saves, publishes or changes Private/Public: you check
everything and press **Save Story** yourself.

## Use
1. Open your story's editor on WAKU (a new story is fine). The WAKU panel
   appears bottom left (F5 if not).
2. **Load your story**: choose or drop the .zip. The panel lists what it found
   and anything over WAKU's limits. **Download a template archive** shows the format.
3. Press **Fill everything** from any step of Craft a Story. The tool opens the
   Prologue step for a moment, fills, and returns to your step. If the editor is
   showing a translation, switch back to the original language first. This fills: title, short summary, content rating,
   audience, genre, hashtags, story introduction HTML, prompt, dialogue
   examples, keyword notes, characters (name, role and summary, introduction,
   1:1 scene requests), up to 3 starts (opening title, prologue in Text or HTML,
   starting context, suggested replies), player name and role, play guide,
   stats and commands.
   Characters, stats and commands are matched by name, so pressing it again
   updates them instead of adding copies. Portraits already uploaded are kept.
4. Images (press **Fill everything** first; the tool opens the right step):
   - **Portraits** (Cast step): one per character, after the characters exist.
     An image named private, hidden or nsfw is never used as a portrait.
   - **Scene images** (Systems step): all at once; WAKU sorts them by file name.
   - **Cover** (Cover step): files whose name starts with "cover".
5. Read the green/yellow box: anything left out is listed with the reason.
   Check the editor, then press **Save Story**.

## Genre
WAKU retired **NSFW** as a genre. A Mature story gets the Mature rating and keeps
the genre from the archive; if there is none, pick one on the Publish step.
Fan fiction also needs the original work and its consent box, filled by hand.

## Archive layout
```
story/
  fields.md        ## Main: Title, Summary, Content Rating, Audience, Genre,
                   Hashtags, Prompt · ## Dialogue Examples · ## Opening (start 1)
                   · ## Start 2 / ## Start 3 · ## Stats · ## Commands
                   · ## Keyword Notes · ## About (HTML)
                   each field = "### Heading" + its text in a ``` block
  characters.md    ## Name, "- 1:1 scene requests: Sometimes", "- Portrait: file",
                   ### Role and Summary (goes to Profile & personality, which
                   players can read), ### Character Core (optional, hidden from
                   players, the AI always knows it), ### Introduction
  update-*.md      optional, read after fields.md; its fields win
  images/          Name_Situation.webp, bg_Place.webp, cover_1.webp
```
Folders and files starting with `_` are ignored.

### Stats
Under `## Stats`, each stat is `### Name`, a meta line, then its rule in a ``` block.
- Score: `Type: Score · Min: 0 · Max: 100 · Start: 50 · Unit: %`
- Grade: `Type: Grade · Levels: Stable, Craving, Severe, Crisis · Start: Craving`
  Levels go lowest to highest, 2 to 12 of them, each up to 20 characters and
  all different. Start must be one of the levels (default: the first one).
  WAKU stores it as `{type:'grade', grades:[...], initial:<index of Start>}`.

## WAKU limits used (read from the editor, 30 Dec 2026)
Title 50 · Summary 100 · Prompt 12,000 · Direction 6,000 · 3 dialogue examples × 500/500 ·
20 keyword notes (5 keywords × 30, text 1,000) · character name 40, role and
summary 500, character core 500, introduction 1,000 text / 10,000 HTML · 3 starts: opening title 60,
prologue 2,000 text / 10,000 HTML, starting context 1,000, 3 replies × 200 ·
player name 40, player role 500, play guide 1,000 · 10 hashtags × 20 ·
7 stats (name 20, unit 6, rule 1,000, grade 2–12 levels × 20) · 20 commands (name 24, description 120,
prompt 2,000) · 13 cover images.
