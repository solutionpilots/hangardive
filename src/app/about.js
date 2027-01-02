const version = () => { document.getElementById("version").textContent = tx("about.version", { version: new URLSearchParams(location.search).get("version") }); };
version(); txChanged(version);
