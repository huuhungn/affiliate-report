# Write shapes of the v2.10.0 client

Firestore rules change additively only: the rules deployed before a release must keep accepting every
write the previous released client (N-1) sends. Each released client gets a folder here named after its
tag, holding one JSON file per write it can send (path, operation, data), and the rules tests replay
every folder against the current `firestore.rules`.

This folder is empty on purpose. v2.10.0 is the first client that writes to Firestore and is not
released yet, so there are no real write shapes to record. Fixtures are captured from the released
client's actual writes (emulator request log or a recorded test run of the tagged build), never written
by hand, and are never edited after the release.
