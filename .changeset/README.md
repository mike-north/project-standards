# Changesets

Add a changeset for each change that should appear in a package release. A push to upstream `main` with pending release changes opens or updates a version pull request. Merging that pull request lets the next push publish versions missing from npm after CI passes.

Enable GitHub Actions to create pull requests in the repository settings. If GitHub holds the version pull request's CI for approval, approve the runs from the pull request before merging.

Configure the npm trusted publisher for `@mike-north/standards-doctor` with owner `mike-north`, repository `project-standards`, and workflow file `release.yml`. Enable direct `npm publish` on the grant and restrict token-based publishing in the package's publishing settings. A new grant must complete its first successful publish within two days. The GitHub-hosted publisher uses OIDC and npm automatically attaches provenance for a public package published from a public repository.
