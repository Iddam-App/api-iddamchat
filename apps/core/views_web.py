from django.shortcuts import render


def landing_view(request):
    return render(request, 'landing.html')


def login_view(request):
    return render(request, 'auth/login.html')


def register_view(request):
    return render(request, 'auth/register.html')


def feed_view(request):
    return render(request, 'app/feed.html')


def hobbies_view(request):
    return render(request, 'app/hobbies.html')


def profile_view(request, user_id=None):
    return render(request, 'app/profile.html')


def edit_profile_view(request):
    return render(request, 'app/edit_profile.html')


def hosting_view(request):
    return render(request, 'app/hosting.html')


def chat_view(request, user_id=None):
    return render(request, 'app/chat.html')


def groups_view(request):
    return render(request, 'app/groups.html')


def post_detail_view(request, pk):
    return render(request, 'app/post_detail.html')


def notifications_view(request):
    return render(request, 'app/notifications.html')


def explore_view(request):
    return render(request, 'app/explore.html')


def events_view(request):
    return render(request, 'app/events.html')


def jobs_view(request):
    return render(request, 'app/jobs.html')


def bible_view(request):
    return render(request, 'app/bible.html')
