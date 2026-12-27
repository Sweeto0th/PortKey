# Canon Events — KAGESEKAI importer

A Chrome extension that fills the KAGESEKAI storyline builder from one .zip:
story fields, characters, character images (with Hidden), backgrounds, cover,
Media Picker block, Secret Mode, content rating and tags.

It never publishes and never changes Visibility. Your storyline stays Private
until you publish it yourself.

## Install
1. Unzip this folder somewhere permanent.
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped folder.
4. Open or refresh (F5) a kagesekai.ai tab. The panel appears bottom right.

## Use
1. **Load your story**: choose or drop your .zip on the panel.
   The panel shows the title, characters, image counts and anything to fix.
   No archive yet? Click **Download a template archive** and fill it in.
2. **Choose what to import**: everything is ticked by default.
3. **Import**: open a storyline editor (the panel links to *Create a new
   storyline* and *My Storylines*), then press **Start import**.
   - On a brand-new storyline the importer stops once after the first save and
     asks you to open the storyline from My Storylines. Do that, press Resume.
   - If something needs you, a yellow **Action needed** box says what to do.
     Fix it, then press **Resume**. Resume continues where it stopped;
     it does not create duplicates.
   - Keep the tab open. 20–30 characters with images take a while.
4. When it says **Import finished**, check the Publish tab, start a test chat,
   and publish when you are happy.

The panel can be dragged by its header and minimised with **–**.

## Archive layout
```
story/
  story-fields.md     Title, Plot Summary, Plot (User), Prompt Plot (AI),
                      Prompt Guideline, AI Reminder, AI Output Reminder,
                      First Message — <name>   (each as "## Heading" + ``` block)
  characters.md       "## 1. Name" + ### Description Summary / Description (User)
                      / Prompt Description (AI) / Example Dialogues
  kage.json           category, rating, secretMode, characterRating,
                      characterSecretMode, tags, cover, mediaPicker
  plot-user.html      optional, replaces Plot (User)
  UPLOAD/
    01_<name>/1_profile, 2_visible, 3_hidden   character images
    NN_backgrounds/                              backgrounds
    NN_illustrations/                            illustrations
    cover file named in kage.json (or *cover*)
```
- The image file name becomes its Short Description, which Media Picker AI
  uses to choose images. Name them as descriptions.
- Folders starting with `_` are ignored.
- Use only `{{user}}` (lowercase) in text fields.

## Troubleshooting
- **No panel**: refresh the KAGE tab after installing.
- **Stuck on a step**: press Pause, then Resume. If it keeps stopping, open
  *Activity log*, copy the last lines and send them to the author.
- **Tools → Copy page report** copies a technical snapshot of the page for
  bug reports.
