from django.core.management.base import BaseCommand

from apps.mediafiles.tasks import expire_media_exports


class Command(BaseCommand):
    help = 'Delete expired export archives, fail stale exports, and abort leftover multipart uploads.'

    def handle(self, *_args, **_options):
        result = expire_media_exports()
        self.stdout.write(self.style.SUCCESS(f'Media export sweep: {result}'))
