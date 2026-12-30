# Later

- [x] Server health: `/api/health` still says ok, when Supabase is down (planned with slice 4.2).
- [x] Library: what was typed in a dialog is lost, when the session ends in the middle of an edit.
- [ ] Sign-up: an error to retry instead of "already exists", when the same email registers twice at the same moment.
- [ ] Removing a title: a character is deleted too, when only a link (no note) ties them to the titles that stay.
- [x] Library: title search stays off until a reload, when the key status failed to load once.
- [ ] Cast: TMDB allows keeping its data for 6 months; nothing refreshes or removes older entries.
- [ ] Cast: a role name of TMDB can give away a surname that is told only later.
- [ ] Canvas: the overview map and the hint can lie on a card or a line in the first view.
- [ ] Cast: a wrong link to TMDB can only be undone by removing the title with its notes. Allow changing the number.
- [ ] Canvas: a very big space (150 cards, 300 lines) is hard to read as a whole and blocks for half a second on load.
- [ ] Canvas: the map may rearrange on a reload, when a late note belongs to an old episode or two titles are in progress.
- [ ] Space: dialogs inside a space lose their text when the session ends.
- [ ] Sources: a crafted Wikipedia tag with a very long name makes `plain` throw; limit its length (research catches the error).
- [ ] Sources: no test for a season that is longer than known while Wikipedia has no page.
- [ ] Sources: True Detective season 4, Firefly and Money Heist get no text, their numbers or names cannot be matched safely.
