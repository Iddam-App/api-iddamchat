from rest_framework import serializers

from apps.core.serializers import UserMinimalSerializer

from .models import Comment, Hashtag, Post, PostHashtag, PostImage, PostVideo, Reaction, SavedPost


class PostImageSerializer(serializers.ModelSerializer):
    class Meta:
        model = PostImage
        fields = ['id', 'image', 'order']


class PostVideoSerializer(serializers.ModelSerializer):
    class Meta:
        model = PostVideo
        fields = ['id', 'video', 'order']


class ReactionSerializer(serializers.ModelSerializer):
    user = UserMinimalSerializer(read_only=True)

    class Meta:
        model = Reaction
        fields = ['id', 'user', 'reaction_type', 'created_at']


class CommentSerializer(serializers.ModelSerializer):
    author = UserMinimalSerializer(read_only=True)
    replies = serializers.SerializerMethodField()

    class Meta:
        model = Comment
        fields = ['id', 'author', 'parent', 'content', 'created_at',
                  'updated_at', 'replies']
        read_only_fields = ['id', 'author', 'created_at', 'updated_at']

    def get_replies(self, obj):
        if obj.parent is None:
            # Uses prefetched replies from view (replies__author)
            replies = list(obj.replies.all())[:5]
            return CommentSerializer(replies, many=True, context=self.context).data
        return []


class HashtagSerializer(serializers.ModelSerializer):
    class Meta:
        model = Hashtag
        fields = ['id', 'name', 'post_count']


class PostSerializer(serializers.ModelSerializer):
    author = UserMinimalSerializer(read_only=True)
    images = PostImageSerializer(many=True, read_only=True)
    videos = PostVideoSerializer(many=True, read_only=True)
    reaction_count = serializers.SerializerMethodField()
    comment_count = serializers.SerializerMethodField()
    my_reaction = serializers.SerializerMethodField()
    is_saved = serializers.SerializerMethodField()
    hashtag_names = serializers.SerializerMethodField()

    class Meta:
        model = Post
        fields = [
            'id', 'author', 'post_type', 'visibility', 'title', 'content',
            'images', 'videos', 'is_pinned', 'is_church_official', 'is_hidden',
            'reaction_count', 'comment_count', 'my_reaction',
            'is_saved', 'hashtag_names', 'created_at', 'updated_at',
        ]
        read_only_fields = ['id', 'author', 'is_church_official', 'created_at', 'updated_at']

    def get_reaction_count(self, obj):
        if hasattr(obj, '_reaction_count'):
            return obj._reaction_count
        return obj.reactions.count()

    def get_comment_count(self, obj):
        if hasattr(obj, '_comment_count'):
            return obj._comment_count
        return obj.comments.count()

    def get_hashtag_names(self, obj):
        # Uses prefetched hashtags__hashtag from view
        return [ph.hashtag.name for ph in obj.hashtags.all()]

    def get_my_reaction(self, obj):
        request = self.context.get('request')
        if request and request.user.is_authenticated:
            # Uses prefetched reactions from view
            for reaction in obj.reactions.all():
                if reaction.user_id == request.user.pk:
                    return reaction.reaction_type
        return None

    def get_is_saved(self, obj):
        if hasattr(obj, '_is_saved'):
            return obj._is_saved
        return False


class PostCreateSerializer(serializers.ModelSerializer):
    images = serializers.ListField(
        child=serializers.ImageField(), required=False, write_only=True,
    )
    videos = serializers.ListField(
        child=serializers.FileField(), required=False, write_only=True,
    )

    class Meta:
        model = Post
        fields = ['id', 'post_type', 'visibility', 'title', 'content',
                  'images', 'videos']
        read_only_fields = ['id']

    def create(self, validated_data):
        images = validated_data.pop('images', [])
        videos = validated_data.pop('videos', [])
        post = Post.objects.create(**validated_data)
        for i, img in enumerate(images):
            PostImage.objects.create(post=post, image=img, order=i)
        for i, vid in enumerate(videos):
            PostVideo.objects.create(post=post, video=vid, order=i)
        return post
