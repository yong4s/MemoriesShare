# Registers the hourly export sweep with django_celery_beat's DatabaseScheduler.

from django.db import migrations
from django.utils import timezone

TASK_NAME = 'mediafiles: expire media exports'
TASK_PATH = 'apps.mediafiles.tasks.expire_media_exports_task'


def schedule_sweep(apps, _schema_editor):
    interval_schedule = apps.get_model('django_celery_beat', 'IntervalSchedule')
    periodic_task = apps.get_model('django_celery_beat', 'PeriodicTask')
    periodic_tasks = apps.get_model('django_celery_beat', 'PeriodicTasks')

    hourly, _ = interval_schedule.objects.get_or_create(every=1, period='hours')
    periodic_task.objects.update_or_create(
        name=TASK_NAME,
        defaults={'task': TASK_PATH, 'interval': hourly, 'enabled': True},
    )
    # Historical models skip PeriodicTask.save(); bump the marker so a running beat reloads.
    periodic_tasks.objects.update_or_create(ident=1, defaults={'last_update': timezone.now()})


def unschedule_sweep(apps, _schema_editor):
    apps.get_model('django_celery_beat', 'PeriodicTask').objects.filter(name=TASK_NAME).delete()
    apps.get_model('django_celery_beat', 'PeriodicTasks').objects.update_or_create(
        ident=1, defaults={'last_update': timezone.now()}
    )


class Migration(migrations.Migration):
    dependencies = [
        ('mediafiles', '0005_media_export_and_slideshow_index'),
        ('django_celery_beat', '0018_improve_crontab_helptext'),
    ]

    operations = [
        migrations.RunPython(schedule_sweep, unschedule_sweep),
    ]
