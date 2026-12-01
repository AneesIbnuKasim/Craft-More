# Craft&More print agent

This optional local service sends 58 mm receipt text to the PSF-20 through the laptop's printer driver. The hosted app cannot access a laptop's USB or Bluetooth devices directly.

## Run

1. Install the PSF-20 driver and add the printer to the laptop's operating system.
2. Confirm the printer name with `lpstat -p -d` on macOS/Linux.
3. Start the agent:

```bash
PRINTER_NAME="your-printer-name" node printer-agent/server.js
```

On Windows, use the vendor driver/application or adapt the `printText` function to the installed printer command.

If the agent is unavailable, the web app falls back to the normal browser print dialog.
