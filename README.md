# Healthy Schools for Every Child

Protect Your Child.

So someone acts before a kid gets sick, not after.

A map of Boston school buildings, and Massachusetts schools beside them. A green dot means the lines we can see are clear. If something is off, a small icon keeps moving over that school until a person looks.

Hackathon exercise. Public data, and a few simulated files that are labeled. Not Boston Public Schools policy. Not medical advice.

## Open it

```bash
python3 -m http.server 4173 -d web
```

Then open http://127.0.0.1:4173

- **Boston** puts all 141 buildings on the map. **Massachusetts** adds the school-nurse asthma file, about 1,350 schools we could place.
- **Parent** shows the moving icons, an alert preview, a letter, and a way to add an anonymous voice.
- **School** sizes the dots by a score, lists the priority schools, and drafts a repair request. A person has to approve it before it is marked submitted.

The child’s asthma note stays in this browser. Counts under 5 are hidden. Nothing is emailed. The audit lines stay on the page.

National coverage comes later.
