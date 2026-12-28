from django.urls import path

from apps.mediafiles.views import FileUploadedAPIView
from apps.mediafiles.views import MediaExportCreateAPIView
from apps.mediafiles.views import MediaExportDetailAPIView
from apps.mediafiles.views import MediaFileAPIView
from apps.mediafiles.views import MediaFileListAPIView

urlpatterns = [
    # RESTful MediaFiles API
    path('', MediaFileListAPIView.as_view(), name='mediafile-list'),  # GET/POST /mediafiles/
    path('exports/', MediaExportCreateAPIView.as_view(), name='mediafile-export-create'),
    path('exports/<uuid:export_uuid>/', MediaExportDetailAPIView.as_view(), name='mediafile-export-detail'),
    path(
        '<uuid:file_uuid>/', MediaFileAPIView.as_view(), name='mediafile-detail'
    ),  # GET/PUT/DELETE /mediafiles/{uuid}/
    # Upload confirmation (still used by the frontend after a presigned PUT)
    path('files/uploaded/', FileUploadedAPIView.as_view(), name='file-uploaded'),
]
