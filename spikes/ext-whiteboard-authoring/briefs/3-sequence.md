Draw a sequence diagram of a login, inside a frame named "Login sequence". Everything below belongs to the frame.

- Five participants across the top, each a box with its name: User, Browser, API server, Auth service, Database.
- Under each participant, a dashed vertical lifeline (a line) running down the diagram.
- The messages, top to bottom, as horizontal arrows from one lifeline to another. Write each message's text as free
  text just above its arrow (not as a label attached to the arrow). Replies are dashed arrows.
  1. User -> Browser: enter email + password
  2. Browser -> API server: POST /login
  3. API server -> Auth service: verify(credentials)
  4. Auth service -> Database: SELECT user by email
  5. Database -> Auth service: user row (reply)
  6. Auth service -> API server: signed token (reply)
  7. API server -> Browser: 200 + session cookie (reply)
  8. Browser -> User: show dashboard (reply)
- A note as free text to the right of the Auth service lifeline, beside messages 4 and 5:
  "passwords are compared with bcrypt".
