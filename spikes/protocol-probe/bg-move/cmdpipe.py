#!/usr/bin/env python3
# Prints each line appended to the command file named by argv[1], polling every 5 ms.
import os, sys, time
path = sys.argv[1]
while not os.path.exists(path):
    time.sleep(0.05)
f = open(path, "r")
f.seek(0, 2)
buf = ""
while True:
    chunk = f.read()
    if chunk:
        buf += chunk
        while "\n" in buf:
            line, buf = buf.split("\n", 1)
            sys.stdout.write(line + "\n")
            sys.stdout.flush()
    else:
        time.sleep(0.005)
