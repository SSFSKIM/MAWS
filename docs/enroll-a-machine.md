# Add a machine with a code

Already enrolled and switching Staging builds? [Update or roll back without enrolling again](staging-swap.md).

On the Mac you’ll work from, open **Settings › Org › Machines › Enroll a machine…**. Choose **Enroll with a code…**, name the machine and make a code. Leave that window open. Only share the code with the person at the machine.

## On the machine you’re adding

**Mac:** install and open MAWS. In **Settings › Org › Enroll this Mac…**, paste the code and choose **Continue**. You don’t need to sign in here.

**Linux:** run the line shown beside the code in a terminal as the user who will do the work. That line installs the same build as the Mac. To install the newest published build from master instead:

```sh
curl -fsSL https://raw.githubusercontent.com/SSFSKIM/MAWS/master/scripts/install-mawsd.sh | sh
```

This installs or updates the systemd service for your account without sudo; a MAWS of that build, or a newer one, that already runs there stays as it is. It needs 64-bit x86 or ARM Linux with glibc and a systemd user manager. Paste the code **only at the hidden prompt**, never in a command. If there’s no terminal, run the command the installer prints in a terminal later. It includes the full path to `mawsd`. If interrupted, run the line again.

To update a machine that is enrolled already, use the line MAWS gives in **Update MAWS…** on that machine’s page. It ends in `update`: it installs that build and stops there, without asking for a code, and it refuses where a newer MAWS is installed.

## Check before approving

Compare the **name, ref and key id** with the Mac that made the code. Approve on that Mac only if all three match. Wait for the machine to say it was approved. The Mac adding it checks the connection.

Closing the window on the machine being added or pressing Ctrl-C during the wait doesn’t end enrollment. On a Mac, return to **Settings › Org › Show enrollment…** to check or end it. On Linux, check with `"${XDG_CONFIG_HOME:-$HOME/.config}/MAWS/mawsd/bin/mawsd" keys`. To replace an existing enrollment, use **Re-enroll…** on the Mac that made the code and run `mawsd enroll --replace` in a terminal on the machine.
