UUID := magnifier-toolbar@manor7777.github.io
DEST := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: schemas pack install link clean
schemas:
	glib-compile-schemas schemas

# Build the zip that gets attached to releases / installed with gnome-extensions
pack: schemas
	rm -f $(UUID).zip
	zip -j -q $(UUID).zip metadata.json extension.js prefs.js stylesheet.css
	zip -q $(UUID).zip schemas/*.gschema.xml schemas/gschemas.compiled
	@echo "built $(UUID).zip"

install: pack
	gnome-extensions install --force $(UUID).zip
	@echo "Log out and back in, then: gnome-extensions enable $(UUID)"

# Developer install: symlink this checkout into the extensions directory
link: schemas
	ln -sfn $(CURDIR) $(DEST)

clean:
	rm -f *.zip schemas/gschemas.compiled
