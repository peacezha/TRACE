from pathlib import Path
import matplotlib as mpl
import matplotlib.font_manager
import pymupdf
from lxml import etree as ET

def style():
    mpl.rcParams.update({'font.family':['Arial' if any(f.name=='Arial' for f in mpl.font_manager.fontManager.ttflist) else 'DejaVu Sans'],'font.size':7.5,'axes.linewidth':.6,
        'axes.spines.top':False,'axes.spines.right':False,'xtick.major.size':2.5,
        'ytick.major.size':2.5,'xtick.major.width':.55,'ytick.major.width':.55,
        'legend.frameon':False,'legend.fontsize':7,'pdf.fonttype':42,
        'svg.fonttype':'none','svg.hashsalt':'plate','lines.linewidth':.85})

def export(fig,base):
    base=Path(base)
    base.parent.mkdir(exist_ok=True,parents=True)
    pdf,svg=base.with_suffix('.pdf'),base.with_suffix('.svg')
    fig.savefig(pdf,dpi=600,metadata={'CreationDate':None})
    fig.savefig(svg,dpi=600,metadata={'Date':None})
    ink='http://www.inkscape.org/namespaces/inkscape'
    ET.register_namespace('inkscape',ink)
    tree=ET.parse(str(svg))
    for g in tree.iter('{http://www.w3.org/2000/svg}g'):
        key=g.get('id','')
        if key.startswith('axes_'):
            ax=fig.axes[int(key[5:])-1]
            g.set('{'+ink+'}groupmode','layer')
            g.set('{'+ink+'}label',ax.get_label() or key)
    tree.write(str(svg),encoding='utf-8',xml_declaration=True)
    with pymupdf.open(pdf) as doc:
        doc[0].get_pixmap(dpi=300).save(str(base.with_suffix('.png')))
    return svg
