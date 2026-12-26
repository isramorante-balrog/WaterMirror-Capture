# Seguridad y privacidad / Security and privacy

## Reportar un problema / Report a problem
Usa **Security, Report a vulnerability** en GitHub. No abras un issue público con detalles que permitan explotarlo.
Please use GitHub private vulnerability reporting instead of a public issue.

## Diseño / Design
- Captures, recordings and recognized text stay on your computer. The only connection the program makes on its own is to GitHub, once a day, to ask which version is the latest. It sends nothing about you or your captures, although GitHub sees your IP address as with any visit. Turn it off in *Ajustes*, *Buscar versiones nuevas cada día* (Settings, Look for new versions every day).
- Captions are written on your computer. The first time, and only when you press *Descargar* (Download), the program gets the speech model from the releases of the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project on GitHub and checks its SHA-256. The sound of your videos is never sent.
- The interface runs sandboxed. It reaches the system through a fixed list of calls and only touches files that you chose or that belong to the library.
- The step guide listens to mouse clicks only while it is running. A recording also keeps where you clicked, next to the video, for the automatic zoom.
- *Mostrar atajos* (Show shortcuts) is off by default. When it is on, the video shows combinations such as Ctrl C and keys such as Enter, only while recording. What you type is never shown or stored, and nothing is kept outside the video.
- To hide data for good, use the solid block and export the image. The library item and the `.zarpa` project keep the original picture and its recognized text so that you can still edit them: **do not send the project file if the data is private**.
- The library is not encrypted. Protect it with your user account and disk encryption.
