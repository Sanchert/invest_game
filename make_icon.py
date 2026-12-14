from PIL import Image, ImageDraw

# 1. Создаем холст в 8 раз больше для идеального сглаживания (32 * 8 = 256)
# Увеличиваем до 1024, чтобы при сжатии края были бархатными
scale = 32
canvas_size = 32 * scale

img = Image.new('RGBA', (canvas_size, canvas_size), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

# 2. Фон (синий квадрат со скругленными углами)
# Радиус скругления 7 * 32
rx = 7 * scale
draw.rounded_rectangle((0, 0, canvas_size, canvas_size), radius=rx, fill=(22, 38, 74))

# 3. Координаты желтой линии (из вашего SVG, умноженные на scale)
points = [
    (6 * scale, 22 * scale),
    (13 * scale, 14 * scale),
    (18 * scale, 18 * scale),
    (26 * scale, 8 * scale)
]
# Толщина линии 3 * 32
width = 3 * scale

# Рисуем саму линию
draw.line(points, fill=(245, 183, 0), width=width, joint="curve")

# 4. Добавляем закругления на концах линии (Pillow не умеет stroke-linecap="round")
for point in (points[0], points[-1]):
    x, y = point
    r = width / 2
    draw.ellipse((x - r, y - r, x + r, y + r), fill=(245, 183, 0))

# 5. Уменьшаем картинку до 256x256 с помощью алгоритма LANCZOS (сглаживание)
img = img.resize((256, 256), Image.Resampling.LANCZOS)

# 6. Сохраняем в ICO
img.save("icon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("Идеальная иконка icon.ico создана!")