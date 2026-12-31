# Release with andoncd

Hands the version you just built to [andoncd](https://andoncd.com). It rolls that version out stage by stage, checks each one, and puts the version before back if something is wrong.

[Watch it happen in a one-minute film](https://andoncd.com/#film): a security update goes out by itself, fails in production and is rolled back.

```yaml
- uses: andoncd/release@v1
  with:
    token: ${{ secrets.ANDONCD_TOKEN }}
    parameters: version=${{ github.sha }}
```

Your build stays as it is, and so does your registry. andoncd gets the version's name, not your code or your artifact.

## Set it up

1. **Make a pipeline** with a parameter for the version. The guide is [Release from your build](https://andoncd.com/docs/tutorial-your-build/).
2. **Make a token.** On andoncd, open **API tokens** and create one with **Only start releases of** your pipeline. It can't change the pipeline, skip its checks or see anything else, so this action accepts no other kind.
3. **Save it** in your repository as the secret `ANDONCD_TOKEN`: **Settings**, **Secrets and variables**, **Actions**.

## A whole workflow

It builds an image, pushes it to GitHub's registry and releases exactly what it built.

```yaml
name: Release
on:
  push:
    branches: [main]

permissions:
  contents: read
  packages: write

jobs:
  release:
    runs-on: ubuntu-latest
    env:
      IMAGE: ghcr.io/acme/web # lowercase
    steps:
      - uses: actions/checkout@v7
      - uses: docker/login-action@v4
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v7
        id: build
        with:
          push: true
          tags: ${{ env.IMAGE }}:${{ github.sha }}
      - uses: andoncd/release@v1
        with:
          token: ${{ secrets.ANDONCD_TOKEN }}
          parameters: image=${{ env.IMAGE }}@${{ steps.build.outputs.digest }}
```

## Inputs

| Input | Meaning |
|---|---|
| `token` | Required. A token that can only start releases of one pipeline. It says which one. |
| `parameters` | What the pipeline asks for, one `name=value` on each line. |
| `host` | Default `https://andoncd.com`. |

## Outputs

| Output | Meaning |
|---|---|
| `run-url` | The run's page. The job's summary links to it too. |
| `run-id` | The run's ID. |

## Good to know

- **The step is green when the release has started,** not when it has finished. andoncd can [tell Slack](https://andoncd.com/docs/notifications/) how it went.
- **Name an exact version,** such as the commit or the image's digest. `latest` may be something else by the time you roll back.
- **Keep your old versions.** andoncd remembers a version's name, not the artifact, so a rollback needs it to be there still.
- **If andoncd can't be reached,** the step tries for about a minute, then fails. If the connection breaks halfway, it doesn't try again, because the release may have started.

Questions? hello@andoncd.com
